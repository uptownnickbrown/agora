"""A tiny local server for reviewing the storyboard: serves qa/video/ and keeps the owner's answers on disk.

  backend/.venv/bin/python scripts/video/review_server.py            # http://localhost:8790/
  backend/.venv/bin/python scripts/video/review_server.py --port 8791

Standard library only. It binds to 127.0.0.1 and does three things:

  GET  /             the storyboard (qa/video/storyboard.html), then any file under qa/video/
                     with a known extension (pages, images, fonts, audio). No directory listings.
  GET  /answers      qa/video/decisions.json, or {} if there is none yet.
  POST /answers      a JSON object (at most 200 KB) in the decisions shape. It is written to
                     decisions.json atomically (temp file, then rename) and the same save is appended
                     as one line to decisions.log.jsonl with a timestamp, so no save is ever lost.
  GET  /recordings   the voiceover takes on disk, newest last, each with its sidecar.
  POST /recordings?kind=full|beat[&beat=N]
                     one take as the raw request body (audio/webm, audio/ogg, audio/mp4 or audio/wav,
                     at most 80 MB), with its sidecar as base64 JSON in the X-Meta header. Written to
                     qa/video/recordings/<kind>/<timestamp>[_beatN].<ext> and .json, atomically. The
                     server chooses the file name; nothing in the request names a path.

Those files are the only things it writes. It sends no CORS headers, so only its own pages can
read or post, and it refuses requests whose Host is not localhost.
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import sys
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
SERVE = (ROOT / "qa" / "video").resolve()
ANSWERS = SERVE / "decisions.json"
LOG = SERVE / "decisions.log.jsonl"
MAX_BODY = 200 * 1024
RECORDINGS = SERVE / "recordings"
MAX_TAKE = 80 * 1024 * 1024
MAX_META = 48 * 1024
AUDIO_EXT = {"audio/webm": ".webm", "audio/ogg": ".ogg", "audio/mp4": ".m4a", "audio/wav": ".wav", "audio/x-wav": ".wav"}
TYPES = {".html": "text/html; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".json": "application/json",
         ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg",
         ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml",
         ".wav": "audio/wav", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".webm": "video/webm", ".ogg": "audio/ogg",
         ".m4a": "audio/mp4",
         ".vtt": "text/vtt; charset=utf-8", ".ttf": "font/ttf", ".woff2": "font/woff2"}
BEAT_STATUS = {None, "", "approve", "change", "cut"}
SHOT_STATUS = {None, "", "keep", "cut", "swap"}


def check(obj) -> str | None:
    """Why this is not a decisions object, or None when it is."""
    if not isinstance(obj, dict):
        return "the body must be a JSON object"
    if obj.get("version") not in (1, 2):
        return "version must be 1 or 2"
    if obj.get("voice_source") not in (None, "own", "tts"):
        return "voice_source must be own or tts"
    if not isinstance(obj.get("recordings", {}), dict):
        return "recordings must be an object"
    for key in ("global", "beats", "shots"):
        if not isinstance(obj.get(key), dict):
            return f"{key} must be an object"
    if not isinstance(obj.get("notes", ""), str):
        return "notes must be text"
    for name, val in obj["global"].items():
        if not isinstance(val, (str, type(None))) or len(str(name)) > 40:
            return f"global.{name} must be text"
    for n, beat in obj["beats"].items():
        if not isinstance(beat, dict) or beat.get("status") not in BEAT_STATUS:
            return f"beats.{n}.status must be approve, change or cut"
        if not isinstance(beat.get("text", ""), str) or not isinstance(beat.get("note", ""), str):
            return f"beats.{n} text and note must be text"
    for sid, shot in obj["shots"].items():
        if not isinstance(shot, dict) or shot.get("status") not in SHOT_STATUS:
            return f"shots.{sid}.status must be keep, cut or swap"
        if not isinstance(shot.get("note", ""), str):
            return f"shots.{sid}.note must be text"
    return None


def save(obj: dict) -> None:
    SERVE.mkdir(parents=True, exist_ok=True)
    tmp = ANSWERS.with_name(f".decisions.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(obj, indent=1, ensure_ascii=False))
    os.replace(tmp, ANSWERS)
    with LOG.open("a") as f:
        f.write(json.dumps({"t": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "answers": obj}, ensure_ascii=False) + "\n")


def list_takes() -> list[dict]:
    out = []
    for kind in ("full", "beat"):
        d = RECORDINGS / kind
        if not d.is_dir():
            continue
        for f in sorted(d.iterdir()):
            if f.suffix.lower() not in AUDIO_EXT.values() or f.name.startswith("."):
                continue
            side = f.with_suffix(".json")
            try:
                meta = json.loads(side.read_text()) if side.exists() else {}
            except Exception:
                meta = {}
            m = re.search(r"_beat(\d+)$", f.stem)
            out.append({"id": f.stem, "kind": kind, "beat": m.group(1) if m else None, "file": f"recordings/{kind}/{f.name}",
                        "bytes": f.stat().st_size, "meta": meta})
    return sorted(out, key=lambda t: t["id"])


def save_take(kind: str, beat: str | None, ext: str, body: bytes, meta: dict) -> dict:
    d = RECORDINGS / kind
    d.mkdir(parents=True, exist_ok=True)
    stem = time.strftime("%Y%m%d-%H%M%S") + (f"_beat{beat}" if kind == "beat" else "")
    base, k = stem, 1
    while (d / f"{base}{ext}").exists() or (d / f"{base}.json").exists():       # two takes in the same second
        k += 1
        base = stem.replace("_beat", f"-{k}_beat") if "_beat" in stem else f"{stem}-{k}"
    for name, data in ((f"{base}.json", json.dumps(meta, indent=1, ensure_ascii=False).encode()), (f"{base}{ext}", body)):
        tmp = d / f".{name}.{os.getpid()}.tmp"
        tmp.write_bytes(data)
        os.replace(tmp, d / name)
    return {"id": base, "kind": kind, "beat": beat, "file": f"recordings/{kind}/{base}{ext}", "bytes": len(body)}


class Handler(BaseHTTPRequestHandler):
    server_version = "AgoraReview/1"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):          # one quiet line per write, nothing per read
        if self.command == "POST":
            sys.stderr.write(f"{time.strftime('%H:%M:%S')} {fmt % args}\n")

    def _local(self) -> bool:
        host = (self.headers.get("Host") or "").split(":")[0].lower()
        return host in ("localhost", "127.0.0.1")

    def _send(self, status: int, body: bytes, ctype: str = "application/json", extra: dict | None = None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status: int, obj):
        self._send(status, json.dumps(obj).encode())

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._local():
            return self._json(HTTPStatus.FORBIDDEN, {"error": "local requests only"})
        path = unquote(urlsplit(self.path).path)
        if path == "/answers":
            try:
                body = ANSWERS.read_bytes() if ANSWERS.exists() else b"{}"
                json.loads(body)
            except Exception:
                body = b"{}"
            return self._send(HTTPStatus.OK, body)
        if path == "/recordings":
            return self._json(HTTPStatus.OK, {"takes": list_takes()})
        if path in ("", "/"):
            path = "/storyboard.html"
        target = (SERVE / path.lstrip("/")).resolve()
        if SERVE not in target.parents or not target.is_file() or target.suffix.lower() not in TYPES \
                or any(part.startswith(".") for part in target.relative_to(SERVE).parts):
            return self._json(HTTPStatus.NOT_FOUND, {"error": "not found"})
        size = target.stat().st_size
        ctype = TYPES.get(target.suffix.lower()) or mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        start, end, status = 0, size - 1, HTTPStatus.OK
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
        if m and (m.group(1) or m.group(2)):                 # audio players seek with byte ranges
            if m.group(1):
                start = int(m.group(1))
                end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            if start > end or start >= size:
                return self._send(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE, b"", ctype, {"Content-Range": f"bytes */{size}"})
            status = HTTPStatus.PARTIAL_CONTENT
        with target.open("rb") as f:
            f.seek(start)
            body = f.read(end - start + 1)
        extra = {"Accept-Ranges": "bytes"}
        if status == HTTPStatus.PARTIAL_CONTENT:
            extra["Content-Range"] = f"bytes {start}-{end}/{size}"
        self._send(status, body, ctype, extra)

    def do_POST(self):
        if not self._local():
            return self._json(HTTPStatus.FORBIDDEN, {"error": "local requests only"})
        if urlsplit(self.path).path == "/recordings":
            return self._take()
        if urlsplit(self.path).path != "/answers":
            return self._json(HTTPStatus.NOT_FOUND, {"error": "not found"})
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            return self._json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "send application/json"})
        try:
            length = int(self.headers.get("Content-Length") or "")
        except ValueError:
            return self._json(HTTPStatus.LENGTH_REQUIRED, {"error": "Content-Length is required"})
        if length > MAX_BODY:
            self.close_connection = True
            return self._json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "answers are limited to 200 KB"})
        try:
            obj = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return self._json(HTTPStatus.BAD_REQUEST, {"error": "the body is not valid JSON"})
        why = check(obj)
        if why:
            return self._json(HTTPStatus.BAD_REQUEST, {"error": why})
        try:
            save(obj)
        except OSError as exc:
            return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"could not write: {exc}"})
        self._json(HTTPStatus.OK, {"ok": True, "saved_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")})


def _take(self):
    """POST /recordings: one take, raw, with its sidecar in a header."""
    import base64
    from urllib.parse import parse_qs

    q = parse_qs(urlsplit(self.path).query)
    kind, beat = (q.get("kind") or [""])[0], (q.get("beat") or [""])[0]
    if kind not in ("full", "beat") or (kind == "beat" and not re.fullmatch(r"\d{1,2}", beat)):
        return self._json(HTTPStatus.BAD_REQUEST, {"error": "kind is full or beat, and a beat take needs beat=N"})
    ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
    if ctype not in AUDIO_EXT:
        return self._json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "send audio/webm, audio/ogg, audio/mp4 or audio/wav"})
    try:
        length = int(self.headers.get("Content-Length") or "")
    except ValueError:
        return self._json(HTTPStatus.LENGTH_REQUIRED, {"error": "Content-Length is required"})
    if length > MAX_TAKE or length <= 0:
        self.close_connection = True
        return self._json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "a take is limited to 80 MB"})
    raw = self.headers.get("X-Meta") or ""
    try:
        meta = json.loads(base64.b64decode(raw).decode("utf-8")) if raw else {}
        if not isinstance(meta, dict) or len(raw) > MAX_META * 2:
            raise ValueError
    except Exception:
        return self._json(HTTPStatus.BAD_REQUEST, {"error": "X-Meta must be base64 JSON"})
    body = self.rfile.read(length)
    if len(body) != length:
        return self._json(HTTPStatus.BAD_REQUEST, {"error": "the upload was cut short"})
    meta.update(kind=kind, beat=beat if kind == "beat" else None, received_at=time.strftime("%Y-%m-%dT%H:%M:%S%z"), bytes=length)
    try:
        out = save_take(kind, beat if kind == "beat" else None, AUDIO_EXT[ctype], body, meta)
    except OSError as exc:
        return self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"could not write: {exc}"})
    self._json(HTTPStatus.OK, {"ok": True, **out})


Handler._take = _take


def main() -> int:
    ap = argparse.ArgumentParser(description="Serve the storyboard review page and keep its answers.")
    ap.add_argument("--port", type=int, default=8790)
    a = ap.parse_args()
    if not (SERVE / "storyboard.html").exists():
        print("qa/video/storyboard.html is missing; run scripts/video/storyboard.py first", file=sys.stderr)
        return 1
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    except OSError as exc:
        print(f"could not listen on 127.0.0.1:{a.port}: {exc}", file=sys.stderr)
        return 1
    httpd.daemon_threads = True
    print(f"Storyboard review: http://localhost:{a.port}/\nAnswers are saved to {ANSWERS}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
