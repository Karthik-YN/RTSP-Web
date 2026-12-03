"""Play once: a publisher that fails part-way continues where it was, it does not replay the segment
from its start (users saw a play-once stream "looping": a source with a timestamp hole made MediaMTX
drop the publisher every few minutes and each retry began again at the start)."""

from __future__ import annotations

import os
import signal
import time

import pytest

from helpers import ffmpeg_publishers, wait_for

pytestmark = pytest.mark.integration

VIDEO = "h264_25fps_audio.mp4"  # 20 s, keyframe every 1 s


def _kill_publisher(rig, sid):
    """Kill the stream's FFmpeg and wait until the supervisor has a new publisher running."""
    old = rig.stream(sid)["pid"]
    pids = ffmpeg_publishers(f"{rig.run_dir_marker()}/{sid}/")
    assert pids, "no publisher found"
    for p in pids:
        os.kill(p, signal.SIGKILL)
    wait_for(lambda: (lambda d: d["status"] == "RUNNING" and d["pid"] not in (None, old)
                      and (d.get("runtime") or {}).get("playback_position_s") is not None)(rig.stream(sid)),
             20, desc="a new publisher")


def test_play_once_continues_after_a_failure_instead_of_starting_over(rig_factory):
    with rig_factory([VIDEO]) as rig:
        s = rig.create("once_r", VIDEO, mode="once")
        sid = s["id"]
        rig.wait_status(sid, "RUNNING")
        time.sleep(8)
        before = rig.stream(sid)["runtime"]["playback_position_s"]
        assert before >= 6, before
        t_kill = time.monotonic()
        _kill_publisher(rig, sid)

        d = rig.stream(sid)
        pos = d["runtime"]["playback_position_s"]
        # continues near where it stopped (not 0); at most about one keyframe interval back
        assert pos >= before - 2.5, (before, pos)
        logs = "\n".join(rig.client.get(f"/api/streams/{sid}/logs?lines=200").json().get("lines", []))
        assert "a retry continues from there" in logs

        done = rig.wait_status(sid, "COMPLETED", 30)
        took = time.monotonic() - t_kill
        # the rest of the 20 s segment (~12 s) plus the retry, not a whole new 20 s pass
        assert took < 20 - before + 6, took
        assert done["desired_state"] == "STOPPED"


def test_a_user_restart_of_play_once_starts_from_the_beginning(rig_factory):
    with rig_factory([VIDEO]) as rig:
        sid = rig.create("once_u", VIDEO, mode="once")["id"]
        rig.wait_status(sid, "RUNNING")
        time.sleep(6)
        _kill_publisher(rig, sid)
        r = rig.client.post(f"/api/streams/{sid}/restart")
        assert r.status_code == 200, r.text
        rig.wait_status(sid, "RUNNING")
        time.sleep(1)
        pos = rig.stream(sid)["runtime"]["playback_position_s"]
        assert pos < 4, pos


def test_loop_streams_are_unchanged_by_a_failure(rig_factory):
    with rig_factory([VIDEO]) as rig:
        sid = rig.create("loop_r", VIDEO, mode="loop")["id"]
        rig.wait_status(sid, "RUNNING")
        time.sleep(5)
        _kill_publisher(rig, sid)
        time.sleep(1)
        d = rig.stream(sid)
        assert d["runtime"]["playback_position_s"] < 4  # a loop retry starts its loop again, as before
        logs = "\n".join(rig.client.get(f"/api/streams/{sid}/logs?lines=200").json().get("lines", []))
        assert "a retry continues from there" not in logs
