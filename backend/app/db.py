from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from .config import get_settings


class Base(DeclarativeBase):
    pass


def make_engine():
    url = get_settings().database_url
    engine = create_async_engine(url, pool_pre_ping=True)
    if url.startswith("sqlite") and ":memory:" not in url:
        # A file-backed SQLite (the dev servers and playtest rigs; production is
        # Postgres): several browsers at once must wait their turn for the one
        # writer instead of failing with "database is locked". WAL lets readers
        # run alongside it; busy_timeout makes a writer wait up to 15 seconds.
        @event.listens_for(engine.sync_engine, "connect")
        def _sqlite_pragmas(dbapi_connection, _record):  # noqa: ANN001
            cur = dbapi_connection.cursor()
            try:
                cur.execute("PRAGMA journal_mode=WAL")
                cur.execute("PRAGMA busy_timeout=15000")
                cur.execute("PRAGMA synchronous=NORMAL")
            finally:
                cur.close()
    return engine


def make_session_factory(engine=None):
    return async_sessionmaker(engine or make_engine(), expire_on_commit=False)
