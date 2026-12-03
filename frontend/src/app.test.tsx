// Whole-app checks for the three sections (Insights, Library, Streams): the real <App /> with its
// router, sidebar and pages, against one fake server. Each section must do its own job only.
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";

// ------------------------------------------------------------------ fake server
const HOUR = 3600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function stream(id: number, name: string, status: "RUNNING" | "STOPPED", slot: number | null, video: number) {
  return {
    id, name, rtsp_url: `rtsp://rig02:8554/${name}`, status, desired_state: status, status_detail: null, slot_id: slot,
    video_id: video, source_rel_path: video === 1 ? "ALPR_gate_01.mp4" : "old.mp4", note: null, owner: null, protected: false,
    playback_mode: "loop", start_offset_s: 0, effective_start_s: 0, end_offset_s: null, effective_end_s: null,
    output_mode: "copy", output_resolution: "1280x720", version: 1, group_id: null, clock: false, clock_tz: "IST",
    last_stop_at: null as string | null, last_start_at: null as string | null, running_since: status === "RUNNING" ? ago(60_000) : null, last_error: null,
    runtime: { viewer_count: 0, viewer_peak_today: 0, preview_watchers: 0, loop_count: 0, readers: [] },
  };
}

function video(id: number, filename: string, extra: Record<string, unknown> = {}) {
  return {
    id, rel_path: filename, filename, size_bytes: 5e6, status: "READY", error: null, container: "mp4", duration_s: 60,
    width: 1280, height: 720, display_width: 1280, display_height: 720, shape: "16:9", is_16_9: true, fps: 25, fps_text: "25",
    is_vfr: false, video_codec: "h264", video_profile: "High", pix_fmt: "yuv420p", bit_depth: 8, audio_codec: null,
    bitrate_bps: 2e6, keyframe_interval_s: 2, compat_mode: "copy", compat_reasons: [], compat_warnings: [],
    thumbnail_url: `/api/videos/${id}/thumbnail?h=abcd${id}`, streams_using: 0, updated_at: ago(0), last_seen_at: ago(0),
    created_at: ago(30 * 24 * HOUR), uploaded_by: null, uploaded_at: null, analytics: [], name_parts: null as unknown, ...extra,
  };
}

const ALPR = { id: 4, name: "VehicleALPR", code: "ALPR", description: "Number plates", sort: 0, slots: 1, slot_ids: [9],
  streams: 2, running: 1, problems: 0, viewers: 0 };
const PPE = { id: 5, name: "PPE", code: "PPE", description: null, sort: 0, slots: 0, slot_ids: [], streams: 0, running: 0, problems: 0, viewers: 0 };
const tree = [
  { id: 1, name: "Traffic", sort: 0, analytics: [ALPR] },
  { id: 2, name: "People", sort: 1, analytics: [PPE] },
];

let streams: ReturnType<typeof stream>[];
let videos: ReturnType<typeof video>[];
let posts: string[];
/** every write as "METHOD path body" */
let writes: { method: string; path: string; body: Record<string, unknown> }[];

function resetData() {
  streams = [stream(1, "ALPR_1", "RUNNING", 9, 1), stream(2, "ALPR_2", "STOPPED", 9, 1), stream(3, "old_cam", "STOPPED", null, 2)];
  videos = [
    video(1, "ALPR_gate_01.mp4", { streams_using: 2, analytics: [{ id: 4, name: "VehicleALPR", slot_id: 9 }] }),
    video(2, "old.mp4", { streams_using: 1 }), // untagged but old: not "new"
    video(3, "FIRE_yard_01.mp4", { created_at: ago(HOUR), uploaded_by: "alice", uploaded_at: ago(HOUR) }), // new, untagged
  ];
  posts = [];
  writes = [];
}

const admin = { username: "anonymous", role: "admin", can_write: true, is_admin: true, auth_enabled: false };
const config = {
  version: "test", public_rtsp_host: "rig02", public_rtsp_port: 8554, warnings: [],
  stream_name_pattern: "^[A-Za-z0-9_-]+$", reserved_names: ["live"],
  rtsp_url_template: "rtsp://{host}:{port}/{name}", max_active_streams: 40, transcode_policy: "auto", min_segment_s: 1,
  allowed_extensions: ["mp4"], upload_max_bytes: 1e10, auth_enabled: false, ffmpeg_version: "6", default_lead_in_mode: "off", default_lead_in_s: 0,
  output: { width: 1280, height: 720, default: "standard", sizes: [], require_16_9: true },
  preview: { threshold_s: 3600, seconds: 120 },
};
const system = {
  cpu_percent: 10, cpu_count: 4, load_avg: null, memory: { total: 8e9, available: 6e9, used: 2e9, percent: 25 }, disks: {},
  ffmpeg_processes: 1, ffmpeg_cpu_percent: 1, ffmpeg_rss_bytes: 1, viewers: 0, warnings: [],
  streams: { total: 3, desired_running: 1, running: 1, errors: 0, error_names: [], transcoding: 0, max_active: 40, max_transcode: 4, capacity_percent: 3 },
};
const detail = {
  ...ALPR, category: { id: 1, name: "Traffic" },
  slots: [{ id: 9, analytics_id: 4, title: "Gate", description: null, sort: 0, video: null, streams: [] as unknown[] }],
};

let nextId = 100;
function route(method: string, path: string, body: Record<string, unknown> = {}): unknown {
  if (method !== "GET") writes.push({ method, path, body });
  if (method === "PATCH") {
    const s = streams.find((x) => `/api/streams/${x.id}` === path)!;
    return { ...s, version: s.version + 1 };
  }
  if (method === "POST") {
    posts.push(path);
    const m = /^\/api\/streams\/(\d+)\/(start|stop|restart)$/.exec(path);
    if (m) return streams.find((s) => s.id === Number(m[1]));
    if (path === "/api/streams/bulk") return { ok: 1, failed: 0, results: [] };
    if (path === "/api/streams/validate") {
      return { ok: true, errors: [], start_s: 0, effective_start_s: 0, end_s: null, effective_end_s: 60, period_s: 60, output_mode: "copy", warnings: [] };
    }
    if (path === "/api/streams") return { ...stream(nextId++, String(body.name), "RUNNING", null, Number(body.video_id)) };
    return {};
  }
  if (/^\/api\/streams\/\d+\/history$/.test(path)) return { hours: 24, since: ago(24 * HOUR), segments: [], running_percent: 0, changes: 0 };
  if (/^\/api\/streams\/\d+\/logs$/.test(path)) return { stream_id: 2, lines: [] };
  const one = /^\/api\/streams\/(\d+)$/.exec(path);
  if (one) {
    const s = streams.find((x) => x.id === Number(one[1]))!;
    return { ...s, ffmpeg_command: null, ffmpeg_command_text: null, config: {}, video: videos.find((v) => v.id === s.video_id) ?? null,
      log_tail: [], events: [], warnings: [], lead_in_mode: "none", lead_in_s: 0, hold_max_s: null, created_at: ago(HOUR) };
  }
  switch (path) {
    case "/api/auth/me": return admin;
    case "/api/config": return config;
    case "/api/system": return system;
    case "/api/mediamtx/status": return { state: "UP", control_mode: "docker", ready_paths: 1, path_count: 3, total_readers: 0, recoveries: 0 };
    case "/api/streams": return streams;
    case "/api/videos": return videos;
    case "/api/analytics": return tree;
    case "/api/analytics/4": return { ...detail, slots: [{ ...detail.slots[0], video: videos[0], streams: streams.filter((s) => s.slot_id === 9) }] };
    case "/api/health/test/last": return { full: null, quick: null, auto_interval_s: 600 };
    case "/api/events": return [{ id: 1, ts: ago(1000), level: "INFO", kind: "stream.start", stream_name: "ALPR_1", username: "x", message: "started ALPR_1" }];
    default: return [];
  }
}

function serve() {
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).split("?")[0];
    const body = route(init?.method ?? "GET", path, init?.body ? JSON.parse(String(init.body)) : {});
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

/** Open the app at a URL, wait for it to boot. */
async function open(url: string) {
  window.history.replaceState(null, "", url);
  const r = render(<App />);
  await screen.findByRole("navigation", { name: "Main" });
  return r;
}

const main = () => screen.getByRole("main");
const STREAM_CONTROL = /^(Start|Stop|Restart)\b/;
/** Buttons that start, stop or restart streams (by visible name), inside the page body. */
const streamControls = () => within(main()).queryAllByRole("button").filter((b) => STREAM_CONTROL.test(b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""));

beforeEach(() => {
  localStorage.clear();
  resetData();
  serve();
});

// ------------------------------------------------------------------ navigation
describe("navigation: three sections", () => {
  it("the menu has exactly Insights, Library and Streams; New stream is not in the top bar", async () => {
    await open("/");
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent?.replace(/\d+( new)?$/, "").trim())).toEqual(["Insights", "Library", "Streams"]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/", "/library", "/streams"]);
    expect(screen.queryByRole("banner") && within(screen.getByRole("banner")).queryByRole("button", { name: /New stream/ })).toBeFalsy();
  });

  it("the Library menu item counts new untagged videos", async () => {
    await open("/");
    const lib = within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: /Library/ });
    await waitFor(() => expect(lib).toHaveTextContent(/^Library1 new$/)); // only FIRE_yard_01: old.mp4 is untagged but not new
  });

  it.each([
    ["/system", "System health"], ["/system?tab=events", "Events"], ["/system?tab=settings", "Settings"],
    ["/health", "System health"], ["/events", "Events"],
  ])("old link %s opens Insights on the %s tab", async (url, tab) => {
    await open(url);
    expect(await screen.findByRole("heading", { name: "Insights" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
  });
});

// ------------------------------------------------------------------ insights
describe("Insights", () => {
  it("shows the overview with each analytics, and links to its streams instead of controlling them", async () => {
    await open("/");
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    const tile = await screen.findByRole("article", { name: "Analytics VehicleALPR" });
    expect(within(tile).getByText("1/2")).toBeInTheDocument(); // live / total
    expect(within(tile).getByRole("link", { name: "Open" })).toHaveAttribute("href", "/analytics/4");
    expect(within(tile).getByRole("link", { name: /Streams/ })).toHaveAttribute("href", "/streams?analytics=4");
    expect(streamControls()).toEqual([]);
  });

  it("has System health, Events and Settings tabs, none with stream controls", async () => {
    const u = userEvent.setup();
    await open("/");
    await screen.findByRole("article", { name: "Analytics VehicleALPR" });
    await u.click(screen.getByRole("tab", { name: "Events" }));
    expect(await screen.findByText("started ALPR_1")).toBeInTheDocument();
    expect(streamControls()).toEqual([]);
    await u.click(screen.getByRole("tab", { name: "System health" }));
    expect(await screen.findByText(/No full test yet/)).toBeInTheDocument();
    expect(streamControls()).toEqual([]);
    await u.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
  });

  it("an analytics page's video card has Start all / Stop all / Restart all for its streams, the rest on Streams", async () => {
    const u = userEvent.setup();
    await open("/analytics/4");
    expect(await screen.findByRole("heading", { level: 1, name: /VehicleALPR/ })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "ALPR_1" })).toHaveAttribute("href", "/streams/1");
    expect(screen.getByRole("link", { name: /Manage streams/ })).toHaveAttribute("href", "/streams?analytics=4");
    expect(screen.getByRole("link", { name: /Manage on Streams/ })).toHaveAttribute("href", "/streams?analytics=4");
    // only the card-wide buttons; no per-stream Start / Stop / Restart here
    expect(streamControls().map((b) => b.getAttribute("aria-label")))
      .toEqual(["Start all streams of Gate", "Stop all streams of Gate", "Restart all streams of Gate"]);
    await u.click(screen.getByRole("button", { name: "Stop all streams of Gate" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", path: "/api/streams/bulk", body: { stream_ids: [1], action: "stop" } }));
    // Start all opens the settings form for the stopped one (ALPR_2)
    await u.click(screen.getByRole("button", { name: "Start all streams of Gate" }));
    expect(await screen.findByRole("heading", { name: "Start ALPR_2" })).toBeInTheDocument();
    expect(screen.queryByTitle("Delete stream")).toBeNull();
    // the breadcrumb leads back to Insights
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Insights" })).toHaveAttribute("href", "/");
  });

  it("an analytics card's New stream uses the shared form: how many cameras, linked to that card", async () => {
    const u = userEvent.setup();
    await open("/analytics/4");
    await u.click(await screen.findByRole("button", { name: /^New stream$/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New stream · Gate" })).toBeInTheDocument();
    await u.selectOptions(within(dialog).getByLabelText("How many cameras"), "2");
    expect(within(dialog).getByLabelText("Name prefix")).toHaveValue("vehiclealpr");
    expect(within(dialog).getByTestId("name-help")).toHaveTextContent("vehiclealpr-1, vehiclealpr-2"); // analytics naming, as before
    const go = screen.getByRole("button", { name: "Create & start 2" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    expect(await screen.findByText("2 streams created")).toBeInTheDocument();
    const made = writes.filter((w) => w.method === "POST" && w.path === "/api/streams");
    // created stopped, then started together in one request (same instant, same frame)
    expect(made.map((w) => [w.body.name, w.body.slot_id, w.body.video_id, w.body.start_now]))
      .toEqual([["vehiclealpr-1", 9, 1, false], ["vehiclealpr-2", 9, 1, false]]);
    const bulk = writes.filter((w) => w.path === "/api/streams/bulk");
    expect(bulk).toHaveLength(1);
    expect(bulk[0].body).toMatchObject({ action: "start", together: true });
    expect((bulk[0].body.stream_ids as number[])).toHaveLength(2);
  });

  it("the old Streams tab of an analytics goes to the Streams page, filtered", async () => {
    await open("/analytics/4?tab=streams");
    expect(await screen.findByRole("heading", { name: "Streams" })).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe("/streams?analytics=4");
  });
});

// ------------------------------------------------------------------ library
describe("Library", () => {
  it("shows every video with its snapshot", async () => {
    await open("/library");
    for (const v of videos) {
      const card = await screen.findByRole("article", { name: new RegExp(`^Video ${v.filename.replace(".", "\\.")}`) });
      expect(card.querySelector("img")).toHaveAttribute("src", v.thumbnail_url);
    }
  });

  it("hovering a snapshot shows the name and metadata", async () => {
    await open("/library");
    const card = await screen.findByRole("article", { name: /^Video ALPR_gate_01\.mp4/ });
    const info = within(card).getByTestId("hover-info");
    expect(info).toHaveTextContent("ALPR_gate_01.mp4");
    expect(info).toHaveTextContent("1280×720 · 25 fps · H264");
    expect(info).toHaveTextContent("1:00"); // duration
    expect(info).toHaveTextContent("Analytics: VehicleALPR");
    expect(info).toHaveTextContent("2 streams");
    expect(info.className).toMatch(/opacity-0/);
    expect(info.className).toMatch(/group-hover:opacity-100/);
  });

  it("highlights the new untagged video and asks to tag it (card, banner, Tag all)", async () => {
    const u = userEvent.setup();
    await open("/library");
    const fresh = await screen.findByRole("article", { name: /^Video FIRE_yard_01\.mp4, new, not in any analytics yet/ });
    expect(within(fresh).getByTestId("new-badge")).toHaveTextContent("New");
    expect(within(fresh).getByTestId("tag-prompt")).toHaveTextContent("add it to its analytics");
    // the old untagged video and the tagged one are not "new"
    expect(within(screen.getByRole("article", { name: /^Video old\.mp4/ })).queryByTestId("new-badge")).toBeNull();
    expect(within(screen.getByRole("article", { name: /^Video ALPR_gate_01\.mp4/ })).queryByTestId("new-badge")).toBeNull();
    const banner = screen.getByTestId("new-videos-banner");
    expect(banner).toHaveTextContent("1 new video is not in any analytics yet");
    expect(banner).toHaveTextContent("FIRE_yard_01.mp4");
    await u.click(within(banner).getByRole("button", { name: /Tag it/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Add FIRE_yard_01.mp4 to analytics");
    expect(within(dialog).getByRole("checkbox", { name: /PPE/ })).toBeInTheDocument();
  });

  it("a video that appears while the page is open is announced, with Tag now", async () => {
    await open("/library");
    await screen.findByRole("article", { name: /^Video FIRE_yard_01\.mp4/ });
    videos = [...videos, video(4, "PPE_site_02.mp4", { created_at: ago(1000) })];
    // the page re-reads the library every 5 s
    expect(await screen.findByText(/PPE_site_02\.mp4 added to the library/, undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tag now" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: /^Video PPE_site_02\.mp4, new/ })).toBeInTheDocument();
  }, 12000);

  it("has no stream start/stop; a video's streams link to the Streams page", async () => {
    await open("/library");
    const card = await screen.findByRole("article", { name: /^Video ALPR_gate_01\.mp4/ });
    const link = await within(card).findByTestId("video-streams");
    expect(link).toHaveTextContent("1/2 streams live");
    expect(link).toHaveAttribute("href", "/streams?q=ALPR_gate_01.mp4");
    // only "Start stream…" (a new stream from a video); nothing that starts, stops or restarts existing ones
    expect(streamControls().filter((b) => !/^Start stream/.test(b.getAttribute("aria-label") ?? ""))).toEqual([]);
  });

  it("a video's ⋯ menu has Start stream…: the New stream form opens right here, with that video", async () => {
    const u = userEvent.setup();
    await open("/library");
    const tile = await screen.findByRole("article", { name: /^Video old\.mp4/ });
    await u.click(within(tile).getByRole("button", { name: "More actions for old.mp4" }));
    await u.click(screen.getByRole("menuitem", { name: /^Start stream…/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New stream" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("How many cameras")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("old.mp4");
    expect(screen.getByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument(); // still on the Library
  });

  it("a video with stopped streams offers to start them again, through their settings form", async () => {
    const u = userEvent.setup();
    await open("/library");
    const tile = await screen.findByRole("article", { name: /^Video ALPR_gate_01\.mp4/ });
    await u.click(within(tile).getByRole("button", { name: "More actions for ALPR_gate_01.mp4" }));
    await u.click(screen.getByRole("menuitem", { name: "Start its 1 stopped stream…" }));
    expect(await screen.findByRole("heading", { name: "Start ALPR_2" })).toBeInTheDocument();
  });

  it("a new video's prompt has Start stream… next to tagging", async () => {
    const u = userEvent.setup();
    await open("/library");
    const fresh = await screen.findByRole("article", { name: /^Video FIRE_yard_01\.mp4/ });
    await u.click(within(within(fresh).getByTestId("tag-prompt")).getByRole("button", { name: "Start stream from FIRE_yard_01.mp4" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("FIRE_yard_01.mp4");
  });

  it("video tiles have no button to make or start a stream (that is on Streams)", async () => {
    await open("/library");
    const tile = await screen.findByRole("article", { name: /^Video ALPR_gate_01\.mp4/ });
    expect(within(tile).queryByRole("button", { name: /New stream/ })).toBeNull();
    expect(within(tile).getAllByRole("button", { name: "Play ALPR_gate_01.mp4" }).length).toBeGreaterThan(0);
    expect(within(main()).queryAllByRole("button", { name: /New stream/ })).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ streams
describe("Streams", () => {
  it("a stream's own page: Start opens its settings first; Settings… is there too", async () => {
    const u = userEvent.setup();
    await open("/streams/2");
    await u.click(await screen.findByRole("button", { name: /^Start$/ }));
    expect(await screen.findByRole("heading", { name: "Start ALPR_2" })).toBeInTheDocument();
    expect(posts).not.toContain("/api/streams/2/start");
  });

  it("shows one tile per video, with all of that video's streams and Start / Stop / Restart all for them", async () => {
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video ALPR_gate_01\.mp4, 1 of 2 streams live/ });
    expect(within(tile).getAllByRole("article").map((a) => a.getAttribute("aria-label")))
      .toEqual(["Stream ALPR_1, RUNNING", "Stream ALPR_2, STOPPED"]);
    expect(screen.getByRole("group", { name: /^Video old\.mp4/ })).toHaveTextContent("old_cam");
    expect(within(tile).getByRole("button", { name: "Start all streams of ALPR_gate_01.mp4" })).toBeEnabled();
    expect(within(tile).getByRole("button", { name: "Stop all streams of ALPR_gate_01.mp4" })).toBeEnabled();
    expect(within(tile).getByRole("button", { name: "Restart all streams of ALPR_gate_01.mp4" })).toBeEnabled();
  });

  it("Start all on a tile opens the settings form for its stopped streams; changes apply to all, then they start", async () => {
    streams[0] = { ...streams[0], status: "STOPPED", desired_state: "STOPPED", running_since: null };
    streams[1] = { ...streams[1], start_offset_s: 5 }; // its own start time: kept, since start is not changed
    const u = userEvent.setup();
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video ALPR_gate_01\.mp4, 0 of 2/ });
    await u.click(within(tile).getByRole("button", { name: "Start all streams of ALPR_gate_01.mp4" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Start 2 streams" })).toBeInTheDocument();
    expect(within(dialog).getByTestId("group-names")).toHaveTextContent("ALPR_1, ALPR_2");
    expect(writes.filter((w) => w.path === "/api/streams/bulk")).toHaveLength(0); // nothing started yet
    await u.click(within(dialog).getByRole("radio", { name: "Play once" }));
    const go = screen.getByRole("button", { name: "Save & start 2" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", path: "/api/streams/bulk", body: { stream_ids: [1, 2], action: "start", together: true } }));
    expect(writes.filter((w) => w.method === "PATCH").map((w) => [w.path, w.body]))
      .toEqual([["/api/streams/1", { mode: "once" }], ["/api/streams/2", { mode: "once" }]]);
  });

  it("Start together can be unticked: starts are then spaced, and the choice is kept for next time", async () => {
    streams[0] = { ...streams[0], status: "STOPPED", desired_state: "STOPPED", running_since: null };
    const u = userEvent.setup();
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video ALPR_gate_01\.mp4, 0 of 2/ });
    await u.click(within(tile).getByRole("button", { name: "Start all streams of ALPR_gate_01.mp4" }));
    const dialog = await screen.findByRole("dialog");
    const box = within(dialog).getByRole("checkbox", { name: /Start together/ });
    expect(box).toBeChecked(); // together by default
    await u.click(box);
    const go = screen.getByRole("button", { name: "Start 2" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", path: "/api/streams/bulk", body: { stream_ids: [1, 2], action: "start" } }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await u.click(within(tile).getByRole("button", { name: "Start all streams of ALPR_gate_01.mp4" }));
    expect(within(await screen.findByRole("dialog")).getByRole("checkbox", { name: /Start together/ })).not.toBeChecked();
  });

  it("Restart all on a video's tile brings its streams back together", async () => {
    streams[1] = { ...streams[1], status: "RUNNING", desired_state: "RUNNING" };
    const u = userEvent.setup();
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video ALPR_gate_01\.mp4, 2 of 2/ });
    await u.click(within(tile).getByRole("button", { name: "Restart all streams of ALPR_gate_01.mp4" }));
    const confirm = await screen.findByRole("dialog");
    expect(confirm).toHaveTextContent("They come back together");
    await u.click(within(confirm).getByRole("button", { name: "Restart 2" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", path: "/api/streams/bulk", body: { stream_ids: [1, 2], action: "restart", together: true } }));
  });

  it("a single stream's form has no Start together", async () => {
    const u = userEvent.setup();
    await open("/streams");
    await u.click(await screen.findByRole("button", { name: /^New stream/ }));
    expect(within(await screen.findByRole("dialog")).queryByRole("checkbox", { name: /Start together/ })).toBeNull();
  });

  it("Start all with one stopped stream opens that stream's own form", async () => {
    const u = userEvent.setup();
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video ALPR_gate_01\.mp4/ });
    await u.click(within(tile).getByRole("button", { name: "Start all streams of ALPR_gate_01.mp4" }));
    expect(await screen.findByRole("heading", { name: "Start ALPR_2" })).toBeInTheDocument();
    const start = screen.getByRole("button", { name: "Start" });
    await waitFor(() => expect(start).toBeEnabled());
    await u.click(start);
    await waitFor(() => expect(posts).toContain("/api/streams/2/start"));
  });

  it("Add streams on a tile asks how many cameras, and creates that many from the video", async () => {
    const u = userEvent.setup();
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video old\.mp4/ });
    await u.click(within(tile).getByRole("button", { name: /Add streams/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New stream" })).toBeInTheDocument();
    await u.selectOptions(within(dialog).getByLabelText("How many cameras"), "4");
    const name = within(dialog).getByLabelText("Name prefix");
    await u.clear(name);
    await u.type(name, "sim");
    expect(within(dialog).getByTestId("name-help")).toHaveTextContent("sim_1, sim_2, sim_3 … sim_4");
    const go = screen.getByRole("button", { name: "Create & start 4" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    expect(await screen.findByText("4 streams created")).toBeInTheDocument();
    const made = writes.filter((w) => w.method === "POST" && w.path === "/api/streams");
    expect(made.map((w) => w.body.name)).toEqual(["sim_1", "sim_2", "sim_3", "sim_4"]);
    expect(made.every((w) => w.body.video_id === 2)).toBe(true);
  });

  it("Play once is sent as chosen, and the next new stream starts on Play once too", async () => {
    const u = userEvent.setup();
    await open("/streams");
    let tile = await screen.findByRole("group", { name: /^Video old\.mp4/ });
    await u.click(within(tile).getByRole("button", { name: /Add streams/ }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /Loop/ })).toBeChecked(); // first time: Loop, as before
    await u.click(within(dialog).getByRole("radio", { name: "Play once" }));
    expect(within(dialog).getByText(/Plays the range one time/)).toBeInTheDocument();
    const go = screen.getByRole("button", { name: "Create & start" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    await waitFor(() => expect(writes.find((w) => w.path === "/api/streams")?.body.mode).toBe("once"));
    await u.click(await screen.findByRole("button", { name: "Done" }));
    tile = await screen.findByRole("group", { name: /^Video old\.mp4/ });
    await u.click(within(tile).getByRole("button", { name: /Add streams/ }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: "Play once" })).toBeChecked();
  });

  it("a stream's ⋯ menu is drawn on top of the page, so the card's edge can't cut it off", async () => {
    const u = userEvent.setup();
    await open("/streams");
    const line = await screen.findByRole("article", { name: "Stream ALPR_2, STOPPED" });
    await u.click(within(line).getByRole("button", { name: "More actions for ALPR_2" }));
    const menu = await screen.findByRole("menu");
    expect(line.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(within(menu).getByRole("menuitem", { name: /Settings/ })).toBeInTheDocument();
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("New stream with Start now off creates the streams stopped (as the old analytics form allowed)", async () => {
    const u = userEvent.setup();
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video old\.mp4/ });
    await u.click(within(tile).getByRole("button", { name: /Add streams/ }));
    await screen.findByRole("dialog");
    const startNow = screen.getByRole("checkbox", { name: "Start now" });
    expect(startNow).toBeChecked(); // on by default: nothing changes for people who don't touch it
    await u.click(startNow);
    const go = screen.getByRole("button", { name: "Create" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    expect(await screen.findByText(/created, not started/)).toBeInTheDocument();
    expect(writes.find((w) => w.path === "/api/streams")!.body.start_now).toBe(false);
  });

  it("Start on a stopped stream opens its settings first, filled in; Start sends them unchanged", async () => {
    const u = userEvent.setup();
    await open("/streams");
    await u.click(within(await screen.findByRole("article", { name: "Stream ALPR_2, STOPPED" })).getByRole("button", { name: "Start ALPR_2" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Start ALPR_2" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Stream name")).toHaveValue("ALPR_2");
    expect(within(dialog).queryByLabelText("How many cameras")).toBeNull();
    expect(within(dialog).getByRole("radio", { name: /Loop/ })).toBeChecked();
    const start = screen.getByRole("button", { name: "Start" });
    await waitFor(() => expect(start).toBeEnabled());
    await u.click(start);
    await waitFor(() => expect(posts).toContain("/api/streams/2/start"));
    expect(writes.some((w) => w.method === "PATCH")).toBe(false); // nothing changed: nothing saved
  });

  it("changed settings are saved, then the stream starts with them", async () => {
    const u = userEvent.setup();
    await open("/streams");
    await u.click(within(await screen.findByRole("article", { name: "Stream ALPR_2, STOPPED" })).getByRole("button", { name: "Start ALPR_2" }));
    const dialog = await screen.findByRole("dialog");
    await u.click(within(dialog).getByRole("radio", { name: "Play once" }));
    await u.type(within(dialog).getByLabelText("Start time"), "10");
    const go = screen.getByRole("button", { name: "Save & start" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    await waitFor(() => expect(posts).toContain("/api/streams/2/start"));
    const patch = writes.find((w) => w.method === "PATCH")!;
    expect(patch.path).toBe("/api/streams/2");
    expect(patch.body).toEqual({ mode: "once", start: "10" });
    expect(writes.findIndex((w) => w.method === "PATCH")).toBeLessThan(writes.findIndex((w) => w.path === "/api/streams/2/start"));
  });

  it("Settings… on a live stream: saving restarts it with the new settings (no separate start)", async () => {
    const u = userEvent.setup();
    await open("/streams");
    const live = await screen.findByRole("article", { name: "Stream ALPR_1, RUNNING" });
    await u.click(within(live).getByRole("button", { name: "More actions for ALPR_1" }));
    await u.click(screen.getByRole("menuitem", { name: /Settings/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Settings · ALPR_1" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Stream name")).toBeDisabled(); // renaming needs a stopped stream
    const save = screen.getByRole("button", { name: "Save & restart" });
    expect(save).toBeDisabled(); // nothing changed yet
    await u.click(within(dialog).getByRole("radio", { name: "Play once" }));
    await waitFor(() => expect(save).toBeEnabled());
    await u.click(save);
    await waitFor(() => expect(writes).toContainEqual({ method: "PATCH", path: "/api/streams/1", body: { mode: "once" } }));
    expect(posts).not.toContain("/api/streams/1/start");
  });

  it("lists every stream, live or stopped", async () => {
    await open("/streams");
    expect(await screen.findByRole("article", { name: "Stream ALPR_1, RUNNING" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Stream ALPR_2, STOPPED" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Stream old_cam, STOPPED" })).toBeInTheDocument();
  });

  it("every card has Start, Stop and Restart; only the ones that apply are enabled", async () => {
    await open("/streams");
    const live = await screen.findByRole("article", { name: "Stream ALPR_1, RUNNING" });
    expect(within(live).getByRole("button", { name: /^Start/ })).toBeDisabled();
    expect(within(live).getByRole("button", { name: "Stop ALPR_1" })).toBeEnabled();
    expect(within(live).getByRole("button", { name: "Restart ALPR_1" })).toBeEnabled();
    const stopped = screen.getByRole("article", { name: "Stream ALPR_2, STOPPED" });
    expect(within(stopped).getByRole("button", { name: "Start ALPR_2" })).toBeEnabled();
    expect(within(stopped).getByRole("button", { name: /^Stop/ })).toBeDisabled();
    expect(within(stopped).getByRole("button", { name: "Restart ALPR_2" })).toBeEnabled();
  });

  it.each([
    ["Stop ALPR_1", "Stream ALPR_1, RUNNING", "/api/streams/1/stop"],
    ["Restart ALPR_1", "Stream ALPR_1, RUNNING", "/api/streams/1/restart"],
    ["Restart old_cam", "Stream old_cam, STOPPED", "/api/streams/3/restart"],
  ])("%s sends the request", async (button, card, path) => {
    const u = userEvent.setup();
    await open("/streams");
    await u.click(within(await screen.findByRole("article", { name: card })).getByRole("button", { name: button }));
    await waitFor(() => expect(posts).toContain(path));
  });

  it("Start all / Stop all / Restart all act on an analytics' streams", async () => {
    const u = userEvent.setup();
    await open("/streams");
    const section = await screen.findByRole("region", { name: "Streams of VehicleALPR" });
    await u.click(within(section).getByRole("button", { name: "Start all" }));
    await waitFor(() => expect(posts).toContain("/api/streams/bulk"));
    expect(within(section).getByRole("button", { name: "Stop all" })).toBeEnabled();
    expect(within(section).getByRole("button", { name: "Restart all" })).toBeEnabled();
  });

  it("each analytics section has Copy RTSP URLs and Export for edge", async () => {
    const u = userEvent.setup();
    await open("/streams");
    const section = await screen.findByRole("region", { name: "Streams of VehicleALPR" });
    await u.click(within(section).getByRole("button", { name: "More for VehicleALPR" }));
    expect(screen.getByRole("menuitem", { name: /Copy RTSP URLs/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Export VehicleALPR for edge/ })).toBeInTheDocument();
  });

  it("?analytics= shows only that analytics' streams", async () => {
    await open("/streams?analytics=4");
    expect(await screen.findByRole("article", { name: "Stream ALPR_1, RUNNING" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: /old_cam/ })).toBeNull();
    expect(screen.getByLabelText("Filter by analytics")).toHaveValue("4");
  });

  it("?q= (a video's streams, from the Library) pre-fills the search", async () => {
    await open("/streams?q=old.mp4");
    expect(await screen.findByRole("article", { name: "Stream old_cam, STOPPED" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: /ALPR_1/ })).toBeNull();
    expect(screen.getByLabelText("Search streams")).toHaveValue("old.mp4");
  });

  it("New stream (button and the N key) opens the create dialog", async () => {
    const u = userEvent.setup();
    await open("/streams");
    await screen.findByRole("article", { name: "Stream ALPR_1, RUNNING" });
    await u.click(within(main()).getByRole("button", { name: /New stream/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => { await u.keyboard("n"); });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});

// ------------------------------------------------------------------ streams: grouping, sort, filters
describe("Streams page: one tile per video, recently used first, Play once for all", () => {
  it("a converted copy's streams are in the original's tile, under the original's analytics", async () => {
    videos[0] = { ...videos[0], name_parts: { what: "ALPR", where: "gate", nn: 1, tags: [] } };
    videos.push(video(4, "ALPR_gate_01_720p.mp4", { name_parts: { what: "ALPR", where: "gate", nn: 1, tags: ["720p"] } }));
    streams.push({ ...stream(4, "gate_720", "RUNNING", null, 4), source_rel_path: "ALPR_gate_01_720p.mp4" });
    await open("/streams");
    const section = await screen.findByRole("region", { name: "Streams of VehicleALPR" });
    const tile = await within(section).findByRole("group", { name: /^Video ALPR_gate_01\.mp4, 2 of 3 streams live/ });
    expect(within(tile).getByRole("article", { name: "Stream gate_720, RUNNING" })).toHaveTextContent("720p copy");
    expect(screen.queryByRole("group", { name: /^Video ALPR_gate_01_720p\.mp4/ })).toBeNull();
  });

  it("sorts by recently used by default: live first, then the most recently stopped; each says when", async () => {
    streams[1] = { ...streams[1], last_start_at: ago(3 * HOUR), last_stop_at: ago(2 * HOUR) };
    streams[2] = { ...streams[2], last_start_at: ago(30 * 60_000), last_stop_at: ago(10 * 60_000), status: "COMPLETED" as never, playback_mode: "once" };
    await open("/streams");
    expect(await screen.findByRole("combobox", { name: "Sort streams" })).toHaveValue("recent");
    const tile = await screen.findByRole("group", { name: /^Video ALPR_gate_01\.mp4/ });
    expect(within(tile).getAllByRole("article").map((a) => a.getAttribute("aria-label")))
      .toEqual(["Stream ALPR_1, RUNNING", "Stream ALPR_2, STOPPED"]);
    expect(within(tile).getByRole("article", { name: "Stream ALPR_1, RUNNING" })).toHaveTextContent(/live since \d/);
    expect(within(tile).getByRole("article", { name: "Stream ALPR_2, STOPPED" })).toHaveTextContent(/stopped \d.* \(2h/);
    // the strip at the top: the streams used in the last 24 h, live first, with when and loop / once
    const recent = screen.getByRole("region", { name: "Recently used streams" });
    expect(within(recent).getAllByRole("button").map((b) => b.textContent)).toEqual([
      expect.stringMatching(/^ALPR_1.*live since .* · loop$/),
      expect.stringMatching(/^old_cam.*finished .* · plays once$/),
      expect.stringMatching(/^ALPR_2.*stopped .* · loop$/),
    ]);
  });

  it("Start all on streams that differ (loop / play once) sets all of them to the choice shown", async () => {
    streams[0] = { ...streams[0], status: "STOPPED", desired_state: "STOPPED", running_since: null, playback_mode: "once" };
    const u = userEvent.setup();
    await open("/streams");
    const tile = await screen.findByRole("group", { name: /^Video ALPR_gate_01\.mp4, 0 of 2/ });
    await u.click(within(tile).getByRole("button", { name: "Start all streams of ALPR_gate_01.mp4" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("mixed-modes")).toHaveTextContent("1 loop, 1 play once): all 2 will be set to Play once");
    const go = screen.getByRole("button", { name: "Save & start 2" });
    await waitFor(() => expect(go).toBeEnabled());
    await u.click(go);
    await waitFor(() => expect(writes.filter((w) => w.method === "PATCH").map((w) => [w.path, w.body]))
      .toEqual([["/api/streams/1", { mode: "once" }], ["/api/streams/2", { mode: "once" }]]));
  });
});

describe("Streams page: which analytics, sort and filters", () => {
  /** a stream made with New stream (no card) from the ALPR-tagged video, playing once, with 2 viewers */
  const addLoose = () => {
    const s = stream(4, "toll_s2", "RUNNING", null, 1);
    s.playback_mode = "once";
    s.runtime.viewer_count = 2;
    streams.push(s);
  };

  it("a stream whose video is tagged is listed under that analytics, not under 'Not in any analytics'", async () => {
    addLoose();
    await open("/streams");
    const alpr = await screen.findByRole("region", { name: "Streams of VehicleALPR" });
    expect(within(alpr).getByRole("article", { name: "Stream toll_s2, RUNNING" })).toBeInTheDocument();
    expect(within(alpr).getByText("1 via video tag")).toBeInTheDocument();
    expect(alpr.textContent).toMatch(/2 live of 3 · 1 stopped/);
    const none = screen.getByRole("region", { name: "Streams of Not in any analytics" });
    expect(within(none).queryByRole("article", { name: /toll_s2/ })).toBeNull();
    expect(within(none).getByRole("article", { name: "Stream old_cam, STOPPED" })).toBeInTheDocument();
    // jump chips with live / total per analytics
    const jump = screen.getByRole("navigation", { name: "Jump to analytics" });
    expect(within(jump).getByRole("button", { name: "VehicleALPR: 2 live of 3" })).toBeInTheDocument();
  });

  it("the analytics filter and the analytics page count it too", async () => {
    addLoose();
    await open("/streams?analytics=4");
    expect(await screen.findByRole("article", { name: "Stream toll_s2, RUNNING" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: /old_cam/ })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Filter by analytics" })).toHaveDisplayValue("VehicleALPR (3)");
  });

  it("the analytics page's video card lists the stream made elsewhere, and its totals include it", async () => {
    addLoose();
    await open("/analytics/4");
    expect(await screen.findByText("3 streams")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "toll_s2" })).toBeInTheDocument();
  });

  it("search finds streams by analytics name; sort and filters go into the address", async () => {
    const u = userEvent.setup();
    addLoose();
    await open("/streams");
    await screen.findByRole("article", { name: "Stream toll_s2, RUNNING" });
    await u.type(screen.getByRole("textbox", { name: "Search streams" }), "vehiclealpr");
    expect(screen.queryByRole("article", { name: /old_cam/ })).toBeNull();
    expect(screen.getAllByRole("article", { name: /^Stream / })).toHaveLength(3);
    await u.clear(screen.getByRole("textbox", { name: "Search streams" }));

    await u.selectOptions(screen.getByRole("combobox", { name: "Sort streams" }), "viewers");
    expect(screen.getAllByRole("article", { name: /^Stream / })[0]).toHaveAccessibleName("Stream toll_s2, RUNNING");
    await waitFor(() => expect(window.location.search).toContain("sort=viewers"));

    await u.click(screen.getByRole("button", { name: /More filters/ }));
    await u.click(within(screen.getByRole("radiogroup", { name: "Playback" })).getByRole("radio", { name: "Play once" }));
    expect(screen.getAllByRole("article", { name: /^Stream / })).toHaveLength(1);
    await waitFor(() => expect(window.location.search).toContain("mode=once"));
    expect(screen.getByRole("button", { name: /More filters \(1\)/ })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getAllByRole("article", { name: /^Stream / })).toHaveLength(4);
  });

  it("a link with filters opens the same view; Collapse all folds every section", async () => {
    const u = userEvent.setup();
    addLoose();
    await open("/streams?viewers=1");
    expect(await screen.findByRole("article", { name: "Stream toll_s2, RUNNING" })).toBeInTheDocument();
    expect(screen.getAllByRole("article", { name: /^Stream / })).toHaveLength(1);
    await u.click(screen.getByRole("checkbox", { name: "Only streams with viewers" }));
    expect(screen.getAllByRole("article", { name: /^Stream / })).toHaveLength(4);
    await u.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryAllByRole("article", { name: /^Stream / })).toHaveLength(0);
    await u.click(screen.getByRole("button", { name: "Expand all" }));
    expect(screen.getAllByRole("article", { name: /^Stream / })).toHaveLength(4);
  });
});
