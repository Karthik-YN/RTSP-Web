# Changelog

Phases 1–11 were built on the branch `feature/live-preview-and-launcher`; Phase 12 on `rig02-phase12-ux-naming-clock`, merged into `main` of the GitHub repository (PR #1, 2026-11-23).

## 2026-12-03 (night): Play once continues after a failure; clean RLVD copies
- **Play once no longer replays from the start after a failure.** When a play-once stream's publisher dropped part-way (MediaMTX timeout on a gap in the file, a crash, a stall), the retry began the segment again from its start, so the stream looked like Loop. The retry now continues where it stopped (at most one keyframe earlier) and the stream finishes as "Played to the end of the segment". Start, Restart and a settings change still play the segment from its start; Loop streams are unchanged. The stream log says "play once: N s of the segment played; a retry continues from there".
- **RLVD camera recordings without holes.** RLVD_camera-day_01, RLVD_red-light_01, RLVD_red-light_02 and RLVD_anpr-camera_01 have holes in their timestamps (footage missing for up to 37 s, e.g. 480 → 498 s), which made MediaMTX drop their streams (rlvd-2 and rlvd-3 failed about 430 times). Their `_h264` copies are re-timed at a constant 25 fps (the holes are closed, nothing else changes) and the streams that played them now play the copies, with the same settings.

## 2026-12-03: One tile per video, recently used first, tagging fixes, Play once for all
- **Converted copies belong to their original.** A 720p, H.264 or 16:9 copy (also older "(camera)" copies) inherits the original's analytics, shown as "via original" (dashed chip). Its streams are listed under that analytics and in the **original's tile** on the Streams page, each marked "720p copy" / "H.264 copy". Before, a copy started untagged: its streams showed under "Not in any analytics" and one video could have three tiles (ALPR_tirupati_01). Copies are no longer flagged as new, untagged videos.
- **Recently used first.** The Streams page sorts by "Recently used" by default: within each analytics, live streams first (most recently started first), then the most recently stopped, started or created. Each stream says when: "live since 14:05 (2h 5m)", "stopped 11:02 (3h ago)", "finished …" for a Play once that ended, "created …, never started". A **Recently used streams** strip at the top lists the streams used in the last 24 h (with login: your own), live ones first. A sort chosen before is kept.
- **Play once for all.** Start all on streams that differ (some loop, some play once) sets all of them to the choice shown, and the form says so. Before, a choice equal to the first stream's was not sent, so the others kept looping.
- **Tags can be removed in the Library.** In the Library's analytics dialog, untick an analytics to take the video out (its card is removed; the video stays). A card that still has streams is not removed (the dialog says why); a copy's inherited analytics is changed on the original.
- **Replace video** on an analytics card no longer offers videos already on another card of that analytics (no more "VehicleALPR, VehicleALPR"), and warns when the card has streams (they keep playing the old video). The card's stream list says which file a stream plays when it is not the card's video (e.g. "720p copy").
- **Remove from this analytics** says how many streams of the video made elsewhere will no longer be listed under it.

## 2026-12-02: Start together
- **A video's streams start in the same instant.** Start all on a video's tile or an analytics video card, and New stream with several cameras, launch every stream at once instead of 2 s apart, so all cameras show the same frame at the same moment (the edge gets one frame per camera in each batch). Measured with 6 cameras: all live 1.5 s after Start all, within 0.1–0.3 s of each other in the video (before: about 2.5 s apart each, 15 s for all six). Streams with a lead-in wait for each other and then start together. Restart all on a tile or video card also brings them back together.
- **Spacing is still there when wanted**: the form has a **Start together (same frame)** tickbox (on by default, the choice kept per browser). Untick it for the old 2 s spacing. Everything else (single starts, the analytics-section and page-wide Start all, selections, crash retries, recovery after a restart) is spaced as before.
- API: `POST /api/streams/bulk` takes `"together": true` for start and restart. Event `streams.together` records each such launch.

## 2026-12-02: Streams page easier to find things in
- **Streams under the right analytics**: a stream belongs to the analytics of the video card it was made from, else to the analytics its video is tagged with. Before, a stream made with New stream, Add streams or the Library showed under "Not in any analytics" even when its video was tagged (VehicleALPR showed 12 streams, 2 of them live; it now shows all 19). The same rule counts streams on the Overview and on each analytics page (its video cards list those streams too, and Start all / Stop all act on them). Section headers say how many are "via video tag".
- **Jump to an analytics**: a row of chips (name, live / total) at the top; a click scrolls to that section. Section headers stay at the top while scrolling and also show how many are stopped. **Collapse all / Expand all**.
- **Sort**: name (as before), status (needing attention and live first), newest, most viewers, longest running. The choice is kept per browser.
- **More filters**: loop or play once, stream copy or transcoding, only streams with viewers. The analytics list shows each one's stream count.
- **Search** also finds streams by analytics name or code.
- **Links keep the view**: search, filters and sort are in the page address (e.g. `/streams?analytics=4&filter=live&sort=viewers`).
- In a video's tile, live streams come first (by name), then stopped and finished ones. "Show all" says how many more. The table has a "Plays" column (loop / once and the range).
- "Not in any analytics" has a "Tag their videos" link to the Library. Its Copy RTSP URLs copies the streams listed in that section.

## 2026-12-02: Fixes (menus, help boxes, Loop / Play once)
- **⋯ menus** open on top of the page instead of inside the card, so a card's edge no longer cuts them off; near the bottom of the window they open upwards.
- **"?" help boxes** in the stream form close when the pointer leaves, on Escape, or on a click anywhere else; they no longer stay over the fields after a click.
- **Loop / Play once**: a new stream starts with the choice last made in a new-stream form on that browser (Loop the very first time), so choosing Play once sticks for the next stream too. The form says what each choice does. Existing streams keep their own setting.
- **Library**: a snapshot's name-and-details overlay no longer stays over the picture after a click (it still shows on hover and keyboard focus).
- **Clock page** fits a phone screen (no sideways scroll).

## 2026-12-01: One tile per video, camera counts, settings on start
- **Streams**: cards are one tile per video (thumbnail, size, fps, length, analytics), listing every stream that plays it with its own Start / Stop / Restart, what it plays (start → end, loop or once), viewers and URL. Each tile has Start all / Stop all / Restart all for that video's streams and **Add streams**. More than 8 streams fold behind "Show all".
- **How many cameras**: the New stream form has a "How many cameras" dropdown (1–64). With more than one, the name is a prefix (`sim_1`, `sim_2`, …, skipping names in use); the form refuses more than the server's free capacity and lists every new URL with "Copy all".
- **Start opens the settings**: Start on a stopped stream opens the same form filled in with its current settings (video, name, start / end, loop, output, clock, lead-in). Start runs it unchanged; "Save & start" saves what changed first; "Save only" keeps it stopped. "Settings…" in a stream's ⋯ menu does the same for a live stream ("Save & restart"). A video tile's **Start all** opens the form too, for all its stopped streams: what is changed applies to each of them (the rest keeps each stream's own value), then they start together. Stop all / Restart all, and the analytics-section and page-wide Start all, act at once as before.
- **Analytics pages**: each video card (e.g. "tirupathitest") has Start all / Stop all / Restart all for its streams; Start all opens the same settings form. Each stream's own controls stay on the Streams page.
- **Library**: tiles have no stream button (Play is the main button). A video's ⋯ menu has **Start stream…** (the New stream form, with how many cameras, opened right on the Library; a not-16:9 video uses its 16:9 copy) and, when it has stopped streams, **Start its N stopped streams…** (their settings form). A new video's tag prompt has Start stream… too.
- **One stream form everywhere**: an analytics card's New stream opens the same form (how many cameras, 1–64), its streams linked to that card and named `<analytics>-N` as before. The separate analytics "Run" form is gone.
- **Stream page**: Start on a stopped stream opens its settings first; a Settings… button changes a live one.
- **Restored**: the stream form's **Start now** tickbox (on by default; off creates the streams stopped, as the old analytics form allowed), and analytics-card streams are named `<analytics>-N` again (next free number), matching existing streams.

## 2026-11-30: Three sections (Insights, Library, Streams)
- **Insights** (`/`): the analytics Overview plus System health, Events and Settings as tabs (the System page is gone; `/system`, `/health` and `/events` links land on the matching tab). Read-only for streams: tiles and analytics pages link to their streams instead of starting or stopping them.
- **Library**: every video with its snapshot; hovering a snapshot shows its name and metadata (resolution, fps, codec, length, size, bitrate, uploader, analytics, streams). A video added in the last 7 days and not in any analytics is highlighted ("New", amber ring, a tag prompt), counted in the menu and in a banner with "Tag all"; a toast offers to tag a video the moment it appears. The page re-reads the library every 5 s. "New stream" hands the video to the Streams page.
- **Streams**: the only place streams are created, started, stopped, restarted and deleted. Every card and table row has Start, Stop and Restart buttons; every stream, stopped or live, is listed. "Copy RTSP URLs / Export for edge" moved here (each analytics section's ⋯ menu). Deep links: `?analytics=<id>`, `?q=<text>`, `?new=<videoId>`.
- API: videos now include `created_at` (when the library first saw the file).

## 2026-11-19 – 23: Phase 12 (RTSP Studio: UX rework, naming, camera-like streams, server clock)
- **RTSP Studio.** New name and icon; Overview home page with analytics by category (replaces the sidebar tree); Streams grouped by analytics as cards or a table; System page with Health, Events and Settings tabs; phone layout; contrast fixes (axe clean); far fewer re-renders and requests.
- **Bulk control.** Select all / several streams to start, stop or delete at once.
- **Naming convention** `WHAT_WHERE_NN[_tag].ext`: Naming guide, upload check (enforce/warn/off), rename through the API without interrupting streams (migration v8); 40 videos renamed.
- **Camera-like streams.** Converter and copies without B-frames, keyframe every 2 s; new streams keep the file's size by default.
- **Duplicates.** A file already in the library is recognised by its content on upload.
- **Server clock.** Optional time (IST/UTC, ms) burned into a stream, rig clock in the top bar and `/clock`, `/api/system/time`, NTP health check.
- **New stream and analytics run dialogs** redesigned (film-strip start/end, searchable video picker, summary); the request sent is unchanged.
- **Playback position** in the portal accounts for the age of FFmpeg's progress report.
- **End-to-end suite** `scripts/e2e/` (browser portal checks + simulated edges, frames, HLS, clock read-back). Final run on the live rig: 320 passed, 0 failed.

## 2026-11-13 – 14: Phase 11 (standard 720p output, library and analytics, responsive)
- **Standard 16:9 1280×720 output.**
  - New streams are scaled to it by default; "Original" keeps the file's size, and admins can pick other sizes.
  - One click makes a 720p copy, which then streams without live transcoding.
  - Videos that are not 16:9 can't be streamed until a 16:9 copy is made (blurred bars, black bars or crop). They stay in the library.
- **Long videos** (over 1 h) play a cached 2-minute H.264 preview in the browser.
- **Uploader record.** Every upload stores the user, time, address and device, shown on the card and in a details dialog.
- **Login with Docker.** Turn it on with `rig02-users` inside the container (docs/DEPLOYMENT.md).
- **Analytics from the library:**
  - add one or many videos to analytics;
  - review name-based suggestions;
  - filter the library by analytics;
  - see analytics chips on each video;
  - see video counts in the sidebar.
- **Library:**
  - equal-size cards;
  - a toolbar with search, sort and filters (shape, uploader, analytics, needs attention);
  - grid or list view;
  - 48 cards at a time;
  - multi-select.
- **Responsive and faster.**
  - Every page works at 375–1440 px; dialogs open full-screen on phones.
  - Pages load on demand, and polling pauses in hidden tabs.
- **Database:** migrations 6 and 7 (shape and uploader columns) run by themselves on start.

## 2026-11-12 – 13: Operations and the shared library
- Docker image and compose file.
- Optional Cloudflare Tunnel and Access.
- Health page with a downloadable report.
- Capacity limits.
- Subnet-aware RTSP addresses.
- Access from any network over Tailscale.
- Play and download library videos in the browser.
- Warnings about long keyframe intervals.
- Convert any video to a universal H.264 copy.

## 2026-11-09 – 11: Analytics and lead-in
- Analytics taskbar (categories → analytics → video placeholders).
- Upload queue.
- 2 s start spacing between streams.
- Per-stream lead-in slate: fixed, or hold until a viewer connects.

## 2026-11-04 – 05: First version
- Video → RTSP stream manager (FastAPI, React, FFmpeg, MediaMTX, SQLite).
- Live preview in the dashboard.
- One-command launcher (`python3 app.py`).
- Demo walkthrough.
