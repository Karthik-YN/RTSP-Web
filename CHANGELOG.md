# Changelog

Phases 1–11 were built on the branch `feature/live-preview-and-launcher`; Phase 12 on `rig02-phase12-ux-naming-clock`, merged into `main` of the GitHub repository (PR #1, 2026-11-23).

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
