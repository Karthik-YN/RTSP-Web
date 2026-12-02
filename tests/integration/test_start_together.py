"""Start together: a video's "Start all" launches every stream in the same instant, so all
cameras show the same frame at the same moment (the edge gets one frame per camera in a batch).
The 2 s start spacing still applies to every other start (test_start_spacing.py).
"""

from __future__ import annotations

import time

import pytest

from test_start_spacing import SPACING, VIDEO, circular, content_positions

pytestmark = pytest.mark.integration

# reader-side jitter (~0.1 s) plus FFmpeg start-up differences between the publishers
SAME_FRAME = 0.5


def _content_spread(pos: dict[str, float], period: float) -> float:
    names = list(pos)
    return max(circular(pos[a], pos[b], period) for a in names for b in names)


@pytest.mark.parametrize("lead_in", ["none", "fixed"])
def test_start_all_together_shows_the_same_frame_on_every_camera(rig_factory, lead_in):
    with rig_factory([VIDEO], start_spacing_s=SPACING) as rig:
        names = [f"tog-{i}" for i in range(1, 7)]
        lead = {"lead_in_mode": lead_in, "lead_in_s": 2} if lead_in == "fixed" else {"lead_in_mode": "none"}
        ids = [rig.create(n, VIDEO, start_now=False, **lead)["id"] for n in names]
        t0 = time.monotonic()
        r = rig.client.post("/api/streams/bulk", json={"stream_ids": ids, "action": "start", "together": True})
        assert r.status_code == 200 and r.json()["ok"] == 6, r.text
        for i in ids:
            rig.wait_status(i, "RUNNING", 30)
        took = time.monotonic() - t0
        print(f"\n6 cameras RUNNING {took:.1f}s after Start all (together, lead-in {lead_in})")
        assert took < 5 * SPACING, "together must not go through the 2 s queue"
        pos = content_positions(rig, names, VIDEO)
        spread = _content_spread(pos, 20.0)
        print(f"content spread {spread:.2f}s: " + ", ".join(f"{n} {p % 20:.2f}" for n, p in pos.items()))
        assert spread <= SAME_FRAME
        kinds = [e["kind"] for e in rig.client.get("/api/events?limit=100").json()]
        assert "streams.together" in kinds

        # Restart all together brings them back in step as well
        r = rig.client.post("/api/streams/bulk", json={"stream_ids": ids, "action": "restart", "together": True})
        assert r.json()["ok"] == 6
        time.sleep(0.5)
        for i in ids:
            rig.wait_status(i, "RUNNING", 30)
        assert _content_spread(content_positions(rig, names, VIDEO), 20.0) <= SAME_FRAME


def test_without_together_bulk_start_is_still_spaced(rig_factory):
    with rig_factory([VIDEO], start_spacing_s=SPACING) as rig:
        names = [f"sp-{i}" for i in range(1, 4)]
        ids = [rig.create(n, VIDEO, start_now=False, lead_in_mode="none")["id"] for n in names]
        r = rig.client.post("/api/streams/bulk", json={"stream_ids": ids, "action": "start"})
        assert r.json()["ok"] == 3
        for i in ids:
            rig.wait_status(i, "RUNNING", 30)
        pos = content_positions(rig, names, VIDEO)
        closest = min(circular(pos[a], pos[b], 20.0) for a in names for b in names if a < b)
        assert closest >= SPACING - 0.15


def test_a_stream_refused_or_stopped_does_not_hold_the_others(rig_factory):
    with rig_factory([VIDEO], start_spacing_s=SPACING) as rig:
        a = rig.create("hold-a", VIDEO, start_now=False, lead_in_mode="fixed", lead_in_s=3)["id"]
        b = rig.create("hold-b", VIDEO, start_now=False, lead_in_mode="fixed", lead_in_s=3)["id"]
        c = rig.create("hold-c", VIDEO, start_now=False, lead_in_mode="none")["id"]
        r = rig.client.post("/api/streams/bulk", json={"stream_ids": [a, b, c, 999999], "action": "start",
                                                       "together": True}).json()
        assert r["ok"] == 3 and r["failed"] == 1
        # c has no lead-in: it waits for a and b
        time.sleep(1.0)
        assert rig.stream(c)["status"] == "STARTING"
        assert "together" in (rig.stream(c)["status_detail"] or "")
        # stopping b during its lead-in: a and c still start, b stays stopped
        assert rig.client.post(f"/api/streams/{b}/stop").status_code == 200
        rig.wait_status(a, "RUNNING", 20)
        rig.wait_status(c, "RUNNING", 20)
        time.sleep(1.0)
        assert rig.stream(b)["status"] == "STOPPED"
        assert _content_spread(content_positions(rig, ["hold-a", "hold-c"], VIDEO), 20.0) <= SAME_FRAME
