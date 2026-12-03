"""Fixtures for the opt-in Postgres concurrency suite (see test_concurrency.py
for what it covers and how to run it). Everything here is skipped unless
AGORA_TEST_PG_URL is set.

Each test gets its own throwaway DATABASE on the server the URL points at
(`agora_pgtest_<hex>`, created before and dropped after), so the suite never
touches an existing database and tests cannot see each other's worlds.
"""
from __future__ import annotations

import os
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import worker
from app.db import Base
from app.deps import set_session_factory
from app.main import app
from tests.pg.arena import Arena

PG_URL = os.environ.get("AGORA_TEST_PG_URL")


def pytest_collection_modifyitems(config, items):
    if PG_URL:
        return
    skip = pytest.mark.skip(reason="set AGORA_TEST_PG_URL to run the Postgres concurrency suite")
    here = os.path.dirname(os.path.abspath(__file__))
    for item in items:
        if str(item.fspath).startswith(here):
            item.add_marker(skip)


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def arena(monkeypatch):
    url = make_url(PG_URL)
    name = f"agora_pgtest_{uuid.uuid4().hex[:12]}"
    admin = create_async_engine(url, isolation_level="AUTOCOMMIT")
    async with admin.connect() as conn:
        await conn.execute(text(f'CREATE DATABASE "{name}"'))
    engine = create_async_engine(url.set(database=name), pool_size=40, max_overflow=80,
                                 pool_timeout=60)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        factory = async_sessionmaker(engine, expire_on_commit=False)
        set_session_factory(factory)
        monkeypatch.setattr(worker, "_factory", factory)   # the cron jobs use it too
        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test",
                               timeout=120) as client:
            yield Arena(engine, factory, client)
    finally:
        await engine.dispose()
        async with admin.connect() as conn:
            await conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        await admin.dispose()
