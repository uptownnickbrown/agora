"""GET /license-auctions/results: the bid ladder once the bell has rung."""
import pytest
from tests.conftest import hdr
from tests.test_api_game import advance_to_week

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def test_results_show_the_ladder_after_the_close(game):
    client = game["client"]
    wid = await advance_to_week(client, game, 5)
    prof, alice, bob = game["instructor"], game["students"][0], game["students"][1]
    r = await client.get(f"/worlds/{wid}/license-auctions/results", headers=hdr(alice["token"]))
    assert r.status_code == 200 and r.json() == []          # nothing has closed yet
    await client.post(f"/worlds/{wid}/instructor/interventions", headers=hdr(prof["token"]),
                      json={"kind": "license_auction",
                            "params": {"good": "glowdye", "auction_id": "g1", "licenses": 1, "close_day_offset": 1}})
    await client.post(f"/worlds/{wid}/license-bids", headers=hdr(alice["token"]), json={"auction_id": "g1", "amount": 150})
    await client.post(f"/worlds/{wid}/license-bids", headers=hdr(bob["token"]), json={"auction_id": "g1", "amount": 90})
    await client.post(f"/worlds/{wid}/instructor/close-day", headers=hdr(prof["token"]))
    await client.post(f"/worlds/{wid}/instructor/close-day", headers=hdr(prof["token"]))
    r = await client.get(f"/worlds/{wid}/license-auctions/results", headers=hdr(bob["token"]))
    assert r.status_code == 200
    (auction,) = r.json()
    assert auction["auction_id"] == "g1" and auction["good"] == "glowdye" and auction["licenses"] == 1
    amounts = [(b["amount"], b["won"], b["you"]) for b in auction["bids"]]
    assert amounts == [(150, True, False), (90, False, True)]   # highest first; bob sees himself
    assert all(b["merchant"] and b["portrait"] for b in auction["bids"])
