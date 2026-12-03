"""The landing-page files, from a finished render: tour.mp4, tour.webm, tour.vtt, tour-poster.jpg.

  backend/.venv/bin/python scripts/video/build.py --out qa/video/agora_tour_final --no-captions --no-webm
  backend/.venv/bin/python scripts/video/landing.py                       # writes frontend/public/landing/tour.*
  backend/.venv/bin/python scripts/video/landing.py --out DIR --mp4-kbps 900 --webm-kbps 680   # trial encodes elsewhere

Reads the cached picture and mix of the last build of tour.yaml without burned captions (qa/video/cache/build/
tour.master.mkv and <stem>.mix.wav; --master/--mix to point elsewhere) and encodes:

  tour.mp4   H.264 High, 1080p30, two-pass at 900 kbit/s (about 15.3 MB), keyframes at every cut and at least every
             10 s, AAC 96 kbit/s (stereo: a mono track measures 3 dB quieter by BS.1770), faststart
  tour.webm  VP9 two-pass at 660 kbit/s (about 11.4 MB; good, cpu-used 1, row-mt, alt-ref, qmax 48 so fades never
             go to mush), same keyframes, Opus 64 kbit/s
  Captions are not muxed into the MP4: browsers ignore an embedded text track, and Safari would list it next to
  the page's own <track>, so the .vtt alone is the captions.
  tour.vtt   the captions track build.py wrote beside the render (his spoken words, word-timed, cue settings that
             keep cues off phone screens, nothing over the end card)
  tour-poster.jpg  the town painting (frontend/public/assets/town/day.webp, the art behind the hub), cropped 16:9
             around the square, 1920x1080, compressed to fit `--poster-kb` (no UI and no text on it)

Voice, picture and captions never leave the machine.
"""
from __future__ import annotations

import argparse
import io
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import ASSETS, CACHE, OUT, ROOT, ffmpeg, run  # noqa: E402

LANDING = ROOT / "frontend" / "public" / "landing"
TO_YUV = "scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p"
COLOR = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]


def seconds(path: Path) -> float:
    r = run([ffmpeg().replace("ffmpeg", "ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path])
    return float(r.stdout.strip())


def cuts(stem: Path) -> list[str]:
    """A keyframe at every cut. Without one, VP9 starves the first frames of a new shot inside a dip or crossfade
    (measured: VMAF 12 on those frames, 57 with the keyframe, for about 1% more bytes)."""
    plan = json.loads(stem.with_suffix(".plan.json").read_text())
    return ["-force_key_frames", ",".join(f"{s['from']:.3f}" for s in plan["shots"] if s["from"] > 0)]


def mp4(master: Path, mix: Path, out: Path, kbps: int, kf: list[str]) -> None:
    log = CACHE / "build" / "landing_x264"
    v = ["-c:v", "libx264", "-preset", "veryslow", "-profile:v", "high", "-b:v", f"{kbps}k", "-g", "300", "-keyint_min", "30",
         "-bf", "3", *kf, *COLOR, "-r", "30"]
    run([ffmpeg(), "-v", "error", "-y", "-i", master, "-vf", TO_YUV, *v, "-pass", "1", "-passlogfile", log, "-an", "-f", "null", "-"])
    run([ffmpeg(), "-v", "error", "-y", "-i", master, "-i", mix, "-map", "0:v", "-map", "1:a", "-vf", TO_YUV, *v,
         "-maxrate", f"{kbps * 3}k", "-bufsize", f"{kbps * 6}k", "-pass", "2", "-passlogfile", log,
         "-c:a", "aac_at", "-b:a", "96k", "-ac", "2", "-shortest", "-movflags", "+faststart", out])


def webm(master: Path, mix: Path, out: Path, kbps: int, kf: list[str]) -> None:
    log = CACHE / "build" / "landing_vp9"
    v = ["-c:v", "libvpx-vp9", "-b:v", f"{kbps}k", "-g", "300", "-row-mt", "1", "-tile-columns", "2", "-auto-alt-ref", "1",
         "-lag-in-frames", "25", "-qmax", "48", *kf, "-pix_fmt", "yuv420p", *COLOR, "-r", "30"]
    run([ffmpeg(), "-v", "error", "-y", "-i", master, "-vf", TO_YUV, *v, "-deadline", "good", "-cpu-used", "4", "-pass", "1",
         "-passlogfile", log, "-an", "-f", "null", "-"])
    run([ffmpeg(), "-v", "error", "-y", "-i", master, "-i", mix, "-map", "0:v", "-map", "1:a", "-vf", TO_YUV, *v,
         "-deadline", "good", "-cpu-used", "1", "-pass", "2", "-passlogfile", log, "-c:a", "libopus", "-b:a", "64k", "-ac", "2",
         "-shortest", out])


def poster(out: Path, kb: int = 198) -> int:
    from PIL import Image, ImageFilter

    im = Image.open(ASSETS / "town" / "day.webp").convert("RGB")
    w = im.width
    h = round(w * 9 / 16)
    y0 = min(max(0, 420), im.height - h)
    img = im.crop((0, y0, w, y0 + h)).resize((1920, 1080), Image.LANCZOS)
    for blur in (0.0, 0.5, 0.8, 1.0):
        src = img.filter(ImageFilter.GaussianBlur(blur)) if blur else img
        for q in range(80, 30, -2):
            b = io.BytesIO()
            src.save(b, "JPEG", quality=q, optimize=True, progressive=True)
            if b.tell() <= kb * 1024:
                out.write_bytes(b.getvalue())
                print(f"poster: {out} {b.tell() // 1024} KB (quality {q}, softened {blur})")
                return b.tell()
    raise SystemExit("poster: could not fit the size budget")


def main() -> int:
    ap = argparse.ArgumentParser(description="Encode the landing-page film files.")
    ap.add_argument("--stem", default=str(OUT / "agora_tour_final"), help="the build whose .vtt and mix to use")
    ap.add_argument("--master", help="the rendered picture (default: the cache of the last build without burned captions)")
    ap.add_argument("--mix", help="the mix WAV (default: the cache of --stem's build)")
    ap.add_argument("--out", default=str(LANDING))
    ap.add_argument("--mp4-kbps", type=int, default=900)
    ap.add_argument("--webm-kbps", type=int, default=660)
    ap.add_argument("--poster-kb", type=int, default=198)
    ap.add_argument("--only", help="comma list of mp4,webm,vtt,poster")
    a = ap.parse_args()
    stem = Path(a.stem)
    master = Path(a.master) if a.master else CACHE / "build" / "tour.master.mkv"
    mix = Path(a.mix) if a.mix else CACHE / "build" / f"{stem.name}.mix.wav"
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    want = set((a.only or "mp4,webm,vtt,poster").split(","))
    if "vtt" in want:
        shutil.copyfile(stem.with_suffix(".vtt"), out / "tour.vtt")
        print(f"vtt: {out / 'tour.vtt'}")
    if "poster" in want:
        poster(out / "tour-poster.jpg", a.poster_kb)
    if "mp4" in want:
        mp4(master, mix, out / "tour.mp4", a.mp4_kbps, cuts(stem))
        print(f"mp4: {out / 'tour.mp4'} {(out / 'tour.mp4').stat().st_size / 1048576:.2f} MB")
    if "webm" in want:
        webm(master, mix, out / "tour.webm", a.webm_kbps, cuts(stem))
        print(f"webm: {out / 'tour.webm'} {(out / 'tour.webm').stat().st_size / 1048576:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
