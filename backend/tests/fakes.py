"""Small stand-ins shared by tests. A written answer is only ever recorded when
a model marked it (a keyword guess is never mastery evidence), so a test that
needs a COUNTED written answer installs this grader first."""
from __future__ import annotations

from types import SimpleNamespace


class Grader:
    """A stand-in Anthropic client that answers every call with `text`."""

    def __init__(self, text: str = "70|A fair start."):
        self.text, self.calls = text, []
        self.messages = SimpleNamespace(create=self._create)

    def with_options(self, **kw):
        return self

    async def _create(self, **kw):
        self.calls.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self.text)],
                               stop_reason="end_turn",
                               usage=SimpleNamespace(input_tokens=10, output_tokens=10))


def install_grader(monkeypatch, text: str = "70|A fair start.") -> Grader:
    from app.pedagogy import tutor

    g = Grader(text)
    monkeypatch.setattr(tutor, "_client", lambda: g)
    return g
