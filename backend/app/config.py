from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "agora"
    # FAILS CLOSED: a deploy that forgets AGORA_ENV is treated as production
    # (no inline magic-link token, no SQLite auto-schema, no unconditional
    # demo reset). Local runs and the test suite say AGORA_ENV=dev|test.
    env: str = "prod"
    # The playtest kit (/dev routes: mint coins, close days, jump weeks) needs
    # BOTH an explicit AGORA_DEV_TOOLS=true AND env dev|test. Production never
    # sets it; see `dev_tools_enabled`.
    dev_tools: bool = False
    database_url: str = "postgresql+asyncpg://agora:agora@localhost:5432/agora"
    # Comma-separated browser origins allowed to call the API.
    cors_origins: str = "http://localhost:5173"

    @field_validator("database_url")
    @classmethod
    def _async_driver(cls, v: str) -> str:
        # Managed Postgres (Railway et al.) hands out bare postgres:// URLs;
        # the app needs the async driver spelled out.
        if v.startswith("postgres://"):
            v = "postgresql://" + v.removeprefix("postgres://")
        if v.startswith("postgresql://"):
            v = "postgresql+asyncpg://" + v.removeprefix("postgresql://")
        return v
    redis_url: str = "redis://localhost:6379/0"
    anthropic_api_key: str = ""
    # Outbound email: "console" logs + stores to email_log (dev); "resend"
    # delivers via the Resend HTTPS API (no SMTP needed on Railway).
    email_provider: str = "console"  # console | resend
    resend_api_key: str = ""
    email_from: str = "Agora <brief@agora.dev>"
    # Frontend origin used to build links inside emails (magic links, dashboards).
    app_base_url: str = "http://localhost:5173"
    # Allows POST /demo/* to mint visitor sessions in the demo world.
    demo_enabled: bool = False
    # Shared secret for HTTPS-triggered ops actions (demo rotation). Empty =
    # those endpoints are disabled.
    ops_token: str = ""
    # Tutor model tiers (DECISIONS.md #7). How each call uses its model
    # (thinking, effort, max_tokens, timeout) is a route in pedagogy/llm.py.
    # Haiku: the Crier's lead polish and the caravan's spoken lines.
    model_classify: str = "claude-haiku-5-5"
    # Sonnet: Pip's chat, the refine/appeal loop, questions written on the fly.
    model_tutor: str = "claude-sonnet-5-5"
    # Grading a one-sentence answer against an explicit rubric is squarely
    # Haiku work, and the latency difference is felt on every single check.
    model_grader: str = "claude-haiku-5-5"
    # Opus: the weekly lecture playbook.
    model_playbook: str = "claude-opus-5-5"
    # Per-world daily spend cap on model calls, in US cents (each call is
    # priced from its model and usage; see pedagogy/llm.py). Once a world's
    # day reaches it, every route answers with its canned fallback until the
    # next world day. A world can carry its own `llm_daily_budget_cents` in
    # World.config. Default sizing: docs/DEPLOY.md.
    llm_daily_budget_cents: int = 400

    model_config = {"env_prefix": "AGORA_", "protected_namespaces": ()}


@lru_cache
def get_settings() -> Settings:
    return Settings()


DEV_ENVS = ("dev", "test")


def dev_tools_enabled(settings: Settings | None = None) -> bool:
    """The one answer to "is the playtest kit on?": an explicit opt-in flag AND
    a dev/test environment. Either one missing (or mistyped) means off."""
    s = settings or get_settings()
    return s.dev_tools is True and s.env in DEV_ENVS
