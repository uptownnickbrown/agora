"""Outbound email: transport + audit log + a tiny markdown-to-HTML renderer.

Providers (settings.email_provider):
- "console" (default/dev): logs the message and stores the full body in
  email_log so it can be inspected; nothing leaves the machine.
- "resend": one JSON POST to the Resend API via httpx — no SMTP, works on
  Railway. Attachments are base64-encoded inline.
"""
from __future__ import annotations

import base64
import html as html_mod
import logging
import re
import uuid
from dataclasses import dataclass, field

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import EmailLog

log = logging.getLogger("agora.email")

RESEND_URL = "https://api.resend.com/emails"


class EmailError(Exception):
    pass


@dataclass
class EmailMessage:
    to: str
    subject: str
    text: str  # plain-text part; markdown reads fine as text
    html: str | None = None
    # (filename, mime_type, content_str)
    attachments: list[tuple[str, str, str]] = field(default_factory=list)


async def deliver(msg: EmailMessage) -> str:
    """Transport only. Returns the provider message id ('' for console).
    Raises EmailError on delivery failure."""
    settings = get_settings()
    if settings.email_provider == "resend":
        return await _deliver_resend(msg, settings.resend_api_key, settings.email_from)
    log.info("email (console) to=%s subject=%r\n%s", msg.to, msg.subject, msg.text)
    return ""


async def _deliver_resend(msg: EmailMessage, api_key: str, sender: str) -> str:
    if not api_key:
        raise EmailError("email_provider=resend but AGORA_RESEND_API_KEY is unset")
    payload: dict = {"from": sender, "to": [msg.to], "subject": msg.subject,
                     "text": msg.text}
    if msg.html:
        payload["html"] = msg.html
    if msg.attachments:
        payload["attachments"] = [
            {"filename": name,
             "content": base64.b64encode(content.encode()).decode()}
            for name, _mime, content in msg.attachments
        ]
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post(
            RESEND_URL, json=payload,
            headers={"Authorization": f"Bearer {api_key}"})
    if resp.status_code >= 300:
        raise EmailError(f"resend returned {resp.status_code}: {resp.text[:300]}")
    return resp.json().get("id", "")


async def send_logged(db: AsyncSession, msg: EmailMessage, *, kind: str,
                      world_id: uuid.UUID | None = None, ref: str = "") -> EmailLog:
    """deliver() + persist an EmailLog row. Console mode stores the full body
    so dev can read what would have been sent."""
    settings = get_settings()
    console = settings.email_provider == "console"
    try:
        provider_id = await deliver(msg)
        status = "console" if console else "sent"
    except EmailError as e:
        log.warning("email delivery failed to=%s kind=%s: %s", msg.to, kind, e)
        provider_id, status = "", "failed"
    row = EmailLog(world_id=world_id, to_email=msg.to, kind=kind, ref=ref,
                   subject=msg.subject[:255], status=status,
                   provider_id=provider_id,
                   body_text=msg.text if console else "")
    db.add(row)
    await db.flush()
    if status == "failed":
        raise EmailError(f"delivery to {msg.to} failed")
    return row


# -- markdown -> simple inline-styled HTML ------------------------------------

_BOLD_RE = re.compile(r"\*\*(?=\S)(.+?)(?<=\S)\*\*")
_ITALIC_RE = re.compile(r"(?<![*\w])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![*\w])")


def _inline(s: str) -> str:
    """Bold and italics; any asterisk left without a partner is dropped, so
    the reader never sees a literal ** in the mail."""
    s = html_mod.escape(s)
    s = _BOLD_RE.sub(r"<b>\1</b>", s)
    s = _ITALIC_RE.sub(r"<i>\1</i>", s)
    return s.replace("*", "")


def brief_shell(course_title: str, week: int, inner_html: str, cta_url: str) -> str:
    """The Monday Brief's dress clothes: a dark-green masthead, a parchment
    body, and one gold button. Inline styles only — email clients eat CSS."""
    return f"""\
<div style="background:#efe9d8;padding:24px 12px;font-family:Georgia,'Times New Roman',serif;">
  <div style="max-width:660px;margin:0 auto;background:#fffdf6;border:1px solid #d9cba8;border-radius:14px;overflow:hidden;">
    <div style="background:#1c2f26;color:#f6efdd;padding:18px 26px;">
      <div style="font-size:12px;letter-spacing:0.22em;text-transform:uppercase;opacity:0.85;">Agora &middot; The Monday Brief</div>
      <div style="font-size:20px;font-weight:700;margin-top:3px;">{course_title}: Week {week} in review</div>
    </div>
    <div style="padding:22px 26px;color:#2b2b25;font-size:15px;line-height:1.55;">
      {inner_html}
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px auto 6px;"><tr>
        <td style="background:#d9a93f;border-radius:10px;">
          <a href="{cta_url}" style="display:inline-block;padding:11px 26px;color:#2b2417;font-weight:700;text-decoration:none;font-family:Georgia,serif;">Open the instructor dashboard</a>
        </td>
      </tr></table>
    </div>
    <div style="padding:14px 26px 18px;border-top:1px solid #efe5cc;color:#6b5d49;font-size:12.5px;">
      Assembled automatically from your section's own market data.
      The gradebook is attached as CSV. You can turn this email off on the
      console's Playbook tab. If you reply, a person answers.
    </div>
  </div>
</div>"""


_TABLE_RULE = re.compile(r"^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$")
_HOOK_RE = re.compile(r"^(?:\*\*)?\s*(Teaching hook)\s*:?\s*(?:\*\*)?\s*:?\s*(.*)$", re.I)


def _cells(row: str) -> list[str]:
    row = row.strip()
    if row.startswith("|"):
        row = row[1:]
    if row.endswith("|"):
        row = row[:-1]
    return [c.strip() for c in row.split("|")]


_RULE_CELL = re.compile(r"^:?-{2,}:?$")


def _split_table_rows(line: str) -> list[str]:
    """A table that arrived as ONE line ("| a | b | |---|---| | 1 | 2 |"): cut
    it back into rows. The rule cells give the column count; each row seam
    left one empty cell behind."""
    cells = _cells(line)
    rule = [i for i, c in enumerate(cells) if _RULE_CELL.match(c)]
    if not rule or len(cells) <= 2 * len(rule):
        return [line]
    n = len(rule)
    head = [c for c in cells[:rule[0]]]
    while len(head) > n and head[-1] == "":
        head.pop()
    rows, rest = [head[:n]], cells[rule[-1] + 1:]
    i = 0
    while i < len(rest):
        if rest[i] == "" and len(rest) - i > n:
            i += 1                       # the seam between two rows
        rows.append(rest[i:i + n])
        i += n
    out = ["| " + " | ".join(rows[0]) + " |", "|" + "---|" * n]
    out += ["| " + " | ".join(r) + " |" for r in rows[1:] if any(r)]
    return out


def _table_html(rows: list[str]) -> str:
    body = [r for r in rows if not _TABLE_RULE.match(r.strip())]
    if not body:
        return ""
    td = "padding:6px 10px;border-bottom:1px solid #e6dcc3;text-align:left;vertical-align:top"
    # A data table: it keeps its table semantics (no role='presentation').
    out = ["<table cellpadding='0' cellspacing='0' "
           "style='border-collapse:collapse;width:100%;margin:8px 0 14px;font-size:14px'>"]
    for i, row in enumerate(body):
        tag = "th" if i == 0 and len(rows) > 1 and len(body) < len(rows) else "td"
        style = td + (";background:#f4ecd8;font-weight:700" if tag == "th" else "")
        out.append("<tr>" + "".join(f"<{tag} style='{style}'>{_inline(c)}</{tag}>"
                                    for c in _cells(row)) + "</tr>")
    out.append("</table>")
    return "".join(out)


def _callout_html(text: str) -> str:
    """A quoted line. A teaching hook gets its label; nothing shows a raw ">"."""
    m = _HOOK_RE.match(text.strip())
    label, rest = ("Teaching hook", m.group(2)) if m else ("", text.strip())
    inner = (f"<b style='letter-spacing:0.04em'>{label}.</b> " if label else "") + _inline(rest)
    return ("<div style='margin:8px 0 14px;padding:10px 14px;background:#f4ecd8;"
            "border-left:4px solid #d9a93f;border-radius:6px'>" + inner + "</div>")


def markdown_to_html(md: str) -> str:
    """Small renderer for our own playbook/digest markdown: #/##/### headings,
    -/1. lists, pipe tables, quoted callouts (teaching hooks), bold/italic,
    paragraphs. Mirrors the console's renderer. Email-safe: inline styles and
    plain tags only."""
    blocks: list[str] = []
    list_items: list[str] = []
    table_rows: list[str] = []

    def flush() -> None:
        nonlocal list_items, table_rows
        if list_items:
            blocks.append("<ul style='margin:4px 0 12px;padding-left:22px'>"
                          + "".join(list_items) + "</ul>")
            list_items = []
        if table_rows:
            blocks.append(_table_html(table_rows))
            table_rows = []

    lines: list[str] = []
    for raw in md.split("\n"):
        lines.extend(_split_table_rows(raw.strip()) if raw.strip().startswith("|") else [raw])
    for line in lines:
        t = line.strip()
        if t.startswith("|") and t.count("|") >= 2:
            if list_items:
                flush()
            table_rows.append(t)
            continue
        if table_rows:
            flush()
        if re.match(r"^#{1,2} ", t):
            flush()
            heading = re.sub(r"^#+ ", "", t)
            blocks.append(f"<h2 style='margin:18px 0 6px;font-size:18px'>"
                          f"{_inline(heading)}</h2>")
        elif t.startswith("### "):
            flush()
            blocks.append(f"<h3 style='margin:14px 0 4px;font-size:15px'>"
                          f"{_inline(t[4:])}</h3>")
        elif t.startswith(">"):
            flush()
            blocks.append(_callout_html(t.lstrip("> ").strip()))
        elif re.match(r"^[-*] ", t):
            list_items.append(f"<li>{_inline(t[2:])}</li>")
        elif re.match(r"^\d+\. ", t):
            item = re.sub(r"^\d+\. ", "", t)
            list_items.append(f"<li>{_inline(item)}</li>")
        elif t == "":
            flush()
        else:
            flush()
            blocks.append(f"<p style='margin:6px 0'>{_inline(t)}</p>")
    flush()
    return ("<div style=\"font-family:Georgia,'Times New Roman',serif;"
            "max-width:640px;margin:0 auto;color:#2b2b25;font-size:15px;"
            "line-height:1.55\">" + "".join(blocks) + "</div>")
