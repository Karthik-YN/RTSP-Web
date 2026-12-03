import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api, ApiError, type StreamInput } from "../services/api";
import { formatDuration, formatTime, parseTime, suggestName, validateName } from "../lib/format";
import type { AppConfig, ClockTz, OutputConfig, Stream, ValidateResult, Video } from "../types/api";
import { LivePlayer } from "./LivePlayer";
import { CopyButton, ErrorBox, Modal, Pill, Spinner, useToast, WarnBox } from "./common";
import { leadInBody, leadInError, LeadInFields, type LeadInValue } from "./LeadIn";
import { useRtspAddress } from "../hooks/useRtspAddress";
import { useRigVideos, useSystemMaybe } from "../hooks/useRigData";
import { TagButton } from "./LibraryAnalytics";
import { FrameAt, Hint, Section, Segmented, SummaryRow, Timeline, useMediaQuery, VideoPicker } from "./FormParts";
import { AlertIcon, CheckIcon, ChevronIcon, ClockIcon, LoopIcon, PlayIcon } from "./icons";

/** An analytics video card the new streams belong to (they are linked to it and named after its analytics). */
export interface StreamSlot { id: number; title: string; analyticsName: string; prefix: string }

export interface StreamTemplate {
  videoId: number; name?: string; start?: string; end?: string; mode?: "loop" | "once"; forceTranscode?: boolean;
  clock?: boolean; clockTz?: ClockTz;
}

/**
 * A video with keyframes far apart (copy mode) makes every new viewer wait for
 * the next keyframe: up to that many seconds of black screen in VLC or on the
 * edge. Offers to re-encode it with a keyframe every 2 s.
 */
export function FastStartNotice({ video, checked, onChange }: {
  video: Video | null; checked: boolean; onChange: (on: boolean) => void;
}) {
  const gop = video?.keyframe_interval_s ?? 0;
  if (!video || gop <= 4 || video.compat_mode !== "copy") return null;
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40"
      data-testid="long-gop">
      <p>
        This video has a keyframe only every {gop.toFixed(1)} s, so a viewer that connects (VLC, the edge)
        may see a black screen for up to {Math.ceil(gop)} s before the picture appears.
      </p>
      <label className="mt-2 flex items-center gap-2 font-medium">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        Re-encode for a fast start (a keyframe every 2 s; uses more server CPU)
      </label>
    </div>
  );
}

/** True when streams from this video are refused because it is not 16:9. */
export function blockedShape(v: Video | null | undefined, out?: OutputConfig): boolean {
  return !!v && !!out?.require_16_9 && v.is_16_9 === false;
}

export const SHAPE_TEXT: Record<string, string> = {
  portrait: "portrait", square: "square", "4:3": "4:3", other: "wide/other", "16:9": "16:9",
};

/** Will this stream be scaled live (costs CPU), or run as-is / from the 720p copy? */
export function outputPlan(v: Video | null, size: string, out?: OutputConfig): "as-is" | "copy" | "live" {
  if (!v || !out || size === "original") return "as-is";
  const [w, h] = size === "standard" ? [out.width, out.height] : size.split("x").map(Number);
  if ((v.display_width ?? v.width) === w && (v.display_height ?? v.height) === h) return "as-is";
  if (size === "standard" && v.copy_720p_id) return "copy";
  return "live";
}


/**
 * Explicit choice when creating a stream: draw the rig's clock (wall-clock time with milliseconds, IST or UTC) on
 * every frame, to compare with the receiver's clock (latency) and line up events. Off by default: it re-encodes.
 */
export function ClockField({ config, value, tz, onChange, idPrefix }: {
  config: AppConfig | null | undefined; value: boolean; tz: ClockTz; onChange: (on: boolean, tz: ClockTz) => void; idPrefix: string;
}) {
  const system = useSystemMaybe();
  if (!config?.features?.includes("clock_overlay")) return null; // older server
  const cap = system?.streams;
  return (
    <div className="space-y-3 rounded-lg p-3 ring-1 ring-inset ring-line" data-testid="clock-field">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-sm font-medium text-fg">
            <ClockIcon className="h-4 w-4 text-muted" /> Server clock in picture
            <Hint label="What the server clock does">The server's own time (NTP-synced) is drawn on every frame, top right:
              date, time and milliseconds. Compare it with the receiver's clock to measure delay, or to line up events
              with frames. The video itself is unchanged otherwise.</Hint>
          </div>
          <p className="mt-0.5 text-xs text-muted">Date, time and ms burned into every frame, for latency tests.</p>
        </div>
        <Segmented name={`${idPrefix}-clock-on`} ariaLabel="Server time as text on the frames" value={value ? "on" : "off"}
          onChange={(v) => onChange(v === "on", tz)}
          options={[{ value: "off", label: "Off" }, { value: "on", label: "On" }]} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={`text-xs font-medium ${value ? "text-muted" : "text-subtle"}`}>Time standard</span>
        <Segmented size="sm" name={`${idPrefix}-clock-tz`} ariaLabel="Clock time zone" value={tz} disabled={!value}
          onChange={(z) => onChange(true, z)}
          options={[{ value: "IST", label: "IST (UTC+5:30)" }, { value: "UTC", label: "UTC" }]} />
      </div>
      <p id={`${idPrefix}-clock-help`} className={`text-xs ${value ? "text-amber-700 dark:text-amber-300" : "text-subtle"}`}>
        {value
          ? <>Re-encodes this stream live: about 1–2 CPU cores at 720p, 4 at 1080p. Counts toward the transcode limit
            {cap ? <> ({cap.transcoding} of {cap.max_transcode} in use)</> : null}.</>
          : "Off: the video is sent as it is, no CPU cost."}
      </p>
    </div>
  );
}

/** Output size of a new stream: the same as the file (default: no scaling), the standard 16:9 size, or (admins) another size. */
export function OutputSizeField({ out, video, value, onChange, isAdmin, idPrefix }: {
  out?: OutputConfig; video: Video | null; value: string; onChange: (v: string) => void; isAdmin: boolean; idPrefix: string;
}) {
  if (!out) return null;
  const std = `${out.width}x${out.height}`;
  const extra = out.sizes.filter((s) => s !== std);
  const plan = outputPlan(video, value, out);
  const orig = video ? `${video.display_width ?? video.width}×${video.display_height ?? video.height}` : "";
  return (
    <div data-testid="output-size">
      <div className="mb-1.5 text-sm font-medium text-fg">Picture size</div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented name={`${idPrefix}-out`} ariaLabel="Output size" value={extra.includes(value) ? "other" : value}
          onChange={(v) => v !== "other" && onChange(v)}
          options={[
            { value: "original", label: `Same as the file${orig && ` (${orig})`}` },
            { value: "standard", label: `${out.width}×${out.height}` },
            ...(extra.includes(value) ? [{ value: "other", label: value.replace("x", "×") }] : []),
          ]} />
        {isAdmin && extra.length > 0 && (
          <select className="input h-9 w-auto py-1 text-sm" aria-label="Other output size"
            value={extra.includes(value) ? value : ""} onChange={(e) => e.target.value && onChange(e.target.value)}>
            <option value="">Other size…</option>
            {extra.map((s) => <option key={s} value={s}>{s.replace("x", "×")}</option>)}
          </select>
        )}
      </div>
      <p className={`mt-1.5 text-xs ${plan === "live" ? "text-amber-700 dark:text-amber-300" : "text-muted"}`} data-testid="output-plan">
        {plan === "as-is" && "Streams the file as it is."}
        {plan === "copy" && "Uses the ready 720p copy of this video: no live transcoding."}
        {plan === "live" && "Scaled live on the server (about one CPU core per stream). Make a 720p copy in the library to stream it without that cost."}
      </p>
    </div>
  );
}

const LEAD_SHORT = (l: LeadInValue) => l.mode === "none" ? "none"
  : l.mode === "hold" ? `until a viewer, then ${l.seconds} s` : `${l.seconds} s slate`;

/** Port of the clipper side service (docker-compose.clipper.yml), used while the main app has no built-in clipper. */
export const CLIPPER_PORT = 8083;
let clipperProbe: Promise<string | null> | null = null;

/** Where the clipper lives: "" = this server (built in), an origin = the side service, null = none. */
export function useClipperBase(builtIn: boolean): string | null {
  const [base, setBase] = useState<string | null>(builtIn ? "" : null);
  useEffect(() => {
    if (builtIn) { setBase(""); return; }
    // 1) behind a proxy/domain that routes to the clipper (same address), 2) the clipper's own port
    const candidates = ["", `${window.location.protocol}//${window.location.hostname}:${CLIPPER_PORT}`];
    clipperProbe ??= (async () => {
      for (const origin of candidates) {
        try {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 3000);
          const r = await fetch(`${origin}/clipper/ping`, { signal: ctl.signal });
          clearTimeout(timer);
          if (r.ok && (await r.json())?.service === "clipper") return origin;
        } catch { /* not there: try the next */ }
      }
      return null; // not running / not reachable: no button
    })();
    let live = true;
    void clipperProbe.then((o) => { if (live) setBase(o); });
    return () => { live = false; };
  }, [builtIn]);
  return base;
}

/** The clipper page (opens in a new tab) for a video, seeded with the dialog's start/end times. */
export function clipperHref(videoId: number, start: number | null, end: number | null, base = ""): string {
  const q = new URLSearchParams();
  if (start !== null) q.set("start", String(start));
  if (end !== null) q.set("end", String(end));
  const qs = q.toString();
  return `${base}/clip/${videoId}${qs ? `?${qs}` : ""}`;
}

/** "Use clipper for this video": always shown; opens the clipper (built in, same address, or port 8083) in a new tab. */
export function ClipperButton({ videoId, start, end, builtIn }: {
  videoId: number; start: number | null; end: number | null; builtIn: boolean;
}) {
  const found = useClipperBase(builtIn);
  const fallback = `${window.location.protocol}//${window.location.hostname}:${CLIPPER_PORT}`;
  const [checked, setChecked] = useState(builtIn);
  useEffect(() => { if (!builtIn) void clipperProbe?.then(() => setChecked(true)); }, [builtIn]);
  const unreachable = checked && found === null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2/60 px-3 py-2 text-xs ring-1 ring-inset ring-line">
      <span className="text-muted">Only some parts of this video needed? Cut and join them into a new library video.</span>
      <a className="btn-secondary btn-xs ml-auto" target="_blank" rel="noopener" data-testid="open-clipper"
        href={clipperHref(videoId, start, end, found ?? fallback)}>
        ✂ Use clipper for this video
      </a>
      {unreachable && (
        <p className="w-full text-amber-700 dark:text-amber-300" data-testid="clipper-unreachable">
          The clipper service could not be reached from this browser (port {CLIPPER_PORT}). If the new tab does not
          load, open RTSP Studio on the office/Tailscale address (http://…:8081), or ask the admin to route this
          address to port {CLIPPER_PORT}.
        </p>
      )}
    </div>
  );
}

/** Settings that only apply at the next start (no restart of a live stream). */
const LEAD_KEYS = new Set(["lead_in_mode", "lead_in_s", "hold_max_s", "clear_hold_max"]);

const MODE_KEY = "rtsp.newStream.playback";
function lastMode(): "loop" | "once" {
  try { return localStorage.getItem(MODE_KEY) === "once" ? "once" : "loop"; } catch { return "loop"; }
}
function rememberMode(m: "loop" | "once") {
  try { localStorage.setItem(MODE_KEY, m); } catch { /* private mode: nothing to remember */ }
}

// Several streams at once: start them in the same instant (same frame on every camera) or keep the
// usual 2 s spacing between starts. The last choice on this browser is kept (together the first time).
const TOGETHER_KEY = "rtsp.startTogether";
function lastTogether(): boolean {
  try { return localStorage.getItem(TOGETHER_KEY) !== "spaced"; } catch { return true; }
}
function rememberTogether(on: boolean) {
  try { localStorage.setItem(TOGETHER_KEY, on ? "together" : "spaced"); } catch { /* private mode: nothing to remember */ }
}

/** How many streams (simulated cameras) one "New stream" can make at once. */
export const STREAM_COUNTS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64];

/**
 * `count` free names `base_1`, `base_2`, … (skipping names already in use); just `base` for one stream.
 * `numbered` (analytics cards): always numbered, `base-1`, `base-2`, … as analytics streams have always been named.
 */
export function seriesNames(base: string, count: number, existing: string[], numbered = false): string[] {
  if (count <= 1 && !numbered) return [base];
  const sep = numbered ? "-" : "_";
  const taken = new Set(existing.map((e) => e.toLowerCase()));
  const out: string[] = [];
  for (let i = 1; out.length < count && i < 100000; i++) {
    const n = `${base}${sep}${i}`;
    if (!taken.has(n.toLowerCase())) out.push(n);
  }
  return out;
}

/**
 * New stream(s), or, with `edit`, the settings of an existing stream: the same form, filled in with what the
 * stream has now. A stopped stream starts with the settings shown (changed or not); a live one restarts
 * with them when something that affects the picture changed.
 */
export function CreateStreamDialog({ videos, streams, config, initialVideoId, template, edit: editOne, group, slot, onClose, onCreated, isAdmin }: {
  videos: Video[]; streams: Stream[]; config: AppConfig; initialVideoId?: number; template?: StreamTemplate; isAdmin?: boolean;
  /** an existing stream: edit its settings (and start it, if it is stopped) instead of creating one */
  edit?: Stream;
  /**
   * Several stopped streams (a video's "Start all"): the form shows the first one's settings; what is changed
   * is applied to every one of them, the rest keeps each stream's own value; then they all start.
   */
  group?: Stream[];
  /** new streams for an analytics video card: that card's video only, linked to it */
  slot?: StreamSlot;
  onClose: () => void; onCreated: () => void;
}) {
  const many = group && group.length > 1 ? group : null;
  const edit = editOne ?? group?.[0];
  const addr = useRtspAddress();
  const rigVideos = useRigVideos();
  const system = useSystemMaybe();
  const toast = useToast();
  const ready = useMemo(() => videos.filter((v) => v.status === "READY" && v.compat_mode !== "reject"
    && (!slot || v.id === initialVideoId)), [videos, slot, initialVideoId]);
  // names in use (in edit mode, not counting the stream's own name)
  const existing = useMemo(() => (edit ? streams.filter((s) => s.id !== edit.id) : streams).map((s) => s.name), [streams, edit]);
  const editLive = !!edit && ["RUNNING", "STARTING", "RESTARTING", "LEAD_IN", "WAITING_FOR_VIEWER"].includes(edit.status);
  const [videoId, setVideoId] = useState<number | null>(edit?.video_id ?? template?.videoId ?? initialVideoId ?? ready[0]?.id ?? null);
  const video = ready.find((v) => v.id === videoId) ?? null;
  const liveVideo = rigVideos?.find((v) => v.id === videoId) ?? null; // fresh analytics tags after tagging
  const [name, setName] = useState(() => edit ? edit.name : slot ? slot.prefix
    : template?.name ? suggestName(template.name, existing)
    : video ? suggestName(video.filename, existing) : "");
  const [nameTouched, setNameTouched] = useState(!!template?.name || !!edit || !!slot);
  const [count, setCount] = useState(1);
  const [start, setStart] = useState(edit ? (edit.start_offset_s > 0 ? formatTime(edit.start_offset_s, true) : "") : template?.start ?? "");
  const [end, setEnd] = useState(edit ? (edit.end_offset_s !== null ? formatTime(edit.end_offset_s, true) : "") : template?.end ?? "");
  // a new stream starts with the playback last chosen in a new-stream form on this browser (Loop the first time)
  const [mode, setModeState] = useState<"loop" | "once">(edit?.playback_mode ?? template?.mode ?? lastMode());
  const setMode = (m: "loop" | "once") => { setModeState(m); if (!edit) rememberMode(m); };
  const loops = many ? many.filter((x) => x.playback_mode === "loop").length : 0;
  const mixedModes = !!many && loops > 0 && loops < many.length;
  const [forceTranscode, setForceTranscode] = useState(edit ? !!edit.force_transcode : template?.forceTranscode ?? false);
  // same size as the file: no scaling unless asked
  const [outputSize, setOutputSize] = useState<string>(edit?.output_size ?? "original");
  const [clock, setClock] = useState<{ on: boolean; tz: ClockTz }>(edit
    ? { on: !!edit.clock, tz: edit.clock_tz ?? "IST" }
    : { on: template?.clock ?? false, tz: template?.clockTz ?? "IST" });
  // the lead-in it starts with (an existing stream's own, else the server default)
  const [initialLead] = useState<LeadInValue>(() => ({
    mode: edit?.lead_in_mode ?? config.default_lead_in_mode ?? "fixed",
    seconds: edit?.lead_in_s ?? config.default_lead_in_s ?? 5,
    holdMax: edit?.hold_max_s ?? null,
  }));
  const [lead, setLead] = useState<LeadInValue>(initialLead);
  const [slider, setSlider] = useState(0);
  const [server, setServer] = useState<ValidateResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [created, setCreated] = useState<Stream[] | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const wide = useMediaQuery("(min-width: 1024px)");
  const formId = useId();

  // suggest a name from the file unless the user typed one
  useEffect(() => {
    if (video && !nameTouched) setName(suggestName(video.filename, existing));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  const st = parseTime(start);
  const en = parseTime(end);
  const names = useMemo(() => seriesNames(name, count, existing, !!slot), [name, count, existing, slot]);
  // "Start now" (on by default): off creates the streams stopped, to start later
  const [startNow, setStartNow] = useState(true);
  const [together, setTogetherState] = useState(lastTogether);
  const setTogether = (on: boolean) => { setTogetherState(on); rememberTogether(on); };
  const nameError = (edit && editLive && name !== edit.name) ? "Stop the stream before renaming it (its RTSP URL changes)."
    : names.map((n) => validateName(n, config.stream_name_pattern, config.reserved_names, existing)).find(Boolean) ?? null;
  // starting more streams than the server's limit allows: the extra ones would be refused
  const cap = system?.streams;
  const free = cap ? Math.max(0, cap.max_active - cap.desired_running) : null;
  const wanted = many ? many.length : edit ? 0 : startNow ? count : 0; // streams created stopped take no capacity
  const countError = wanted > 0 && free !== null && wanted > free
    ? `The server can run ${free} more stream${free === 1 ? "" : "s"} now (limit ${cap!.max_active}). ${many ? "Stop some first, or start these one by one." : "Pick fewer, or stop some first."}`
    : null;
  const dur = video?.duration_s ?? null;
  let rangeError: string | null = st.error || en.error;
  if (!rangeError && dur !== null) {
    const s = st.seconds ?? 0;
    if (s >= dur) rangeError = `Start is beyond the end of the file (${formatTime(dur)}).`;
    else if (en.seconds !== null && en.seconds <= s) rangeError = "End must be after start.";
    else if (en.seconds !== null && en.seconds > dur + 0.001) rangeError = `End is beyond the end of the file (${formatTime(dur)}).`;
  }

  const body: StreamInput | null = video ? {
    name: names[0] ?? name, video_id: video.id, start: start.trim() || null, end: end.trim() || null, mode,
    force_transcode: forceTranscode, output_size: outputSize,
    ...(config.features?.includes("clock_overlay") ? { clock: clock.on, clock_tz: clock.tz } : {}),
  } : null;

  // debounced server-side dry run (keyframe alignment, codec decision, warnings)
  const reqSeq = useRef(0);
  useEffect(() => {
    setServer(null);
    if (!body || rangeError) return;
    const my = ++reqSeq.current;
    setChecking(true);
    const t = setTimeout(async () => {
      try {
        let r = await api.validate(body);
        // editing: the stream's own name is "in use" by itself, not a problem
        if (edit && body.name.toLowerCase() === edit.name.toLowerCase()) {
          const errors = (r.errors ?? []).filter((e) => e.field !== "name");
          r = { ...r, errors, ok: errors.length === 0 && r.effective_start_s != null };
        }
        if (my === reqSeq.current) setServer(r);
      } catch (e) {
        if (my === reqSeq.current) setServer({ ok: false, errors: [{ field: null, message: (e as ApiError).message }] } as ValidateResult);
      } finally {
        if (my === reqSeq.current) setChecking(false);
      }
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, names[0], start, end, mode, forceTranscode, outputSize, rangeError, clock.on, clock.tz]);

  const serverErrors = server?.errors ?? [];
  const leadErr = lead.mode !== "none" ? leadInError(String(lead.seconds)) : null;
  const canSubmit = !!body && !nameError && !countError && !rangeError && !submitting && server?.ok === true && !leadErr;

  // editing: only what differs from the stream now is sent
  const changes = useMemo(() => {
    if (!edit || !video) return {};
    const c: Record<string, unknown> = {};
    if (video.id !== edit.video_id) c.video_id = video.id;
    if (!many && name !== edit.name) c.name = name;
    if (Math.abs((st.seconds ?? 0) - edit.start_offset_s) > 0.0005) c.start = start.trim() || "0";
    if (en.seconds === null && edit.end_offset_s !== null) c.clear_end = true;
    else if (en.seconds !== null && (edit.end_offset_s === null || Math.abs(en.seconds - edit.end_offset_s) > 0.0005)) c.end = end.trim();
    // several streams that differ (some loop, some play once): the form shows one choice, so it applies to all of them
    // (before, a choice equal to the first stream's was not sent, and the others kept looping)
    if (mode !== edit.playback_mode || mixedModes) c.mode = mode;
    if (forceTranscode !== !!edit.force_transcode) c.force_transcode = forceTranscode;
    if (outputSize !== (edit.output_size ?? "original")) c.output_size = outputSize;
    if (config.features?.includes("clock_overlay") && (clock.on !== !!edit.clock || (clock.on && clock.tz !== (edit.clock_tz ?? "IST")))) {
      c.clock = clock.on; c.clock_tz = clock.tz;
    }
    const lb = leadInBody(lead);
    if (lb.lead_in_mode !== initialLead.mode || lb.lead_in_s !== initialLead.seconds
      || (lb.lead_in_mode === "hold" && lb.hold_max_s !== initialLead.holdMax)) {
      c.lead_in_mode = lb.lead_in_mode; c.lead_in_s = lb.lead_in_s;
      if (lb.hold_max_s != null) c.hold_max_s = lb.hold_max_s; else c.clear_hold_max = true;
    }
    return c;
  }, [edit, many, mixedModes, video, name, st.seconds, start, en.seconds, end, mode, forceTranscode, outputSize, clock.on, clock.tz, lead, initialLead, config.features]);
  const changed = Object.keys(changes).length > 0;

  /** Editing: save the changes, then (`andStart`) start the stopped stream. */
  const saveEdit = async (andStart: boolean) => {
    if (!edit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      let version = edit.version;
      if (changed) version = (await api.update(edit.id, version, changes as Parameters<typeof api.update>[2])).version;
      if (andStart) await api.action(edit.id, "start", version);
      const restarts = Object.keys(changes).some((k) => !LEAD_KEYS.has(k));
      toast("ok", andStart ? `${name}: starting${changed ? " with the new settings" : ""}.`
        : editLive ? `${name}: saved${restarts ? ", restarting with the new settings" : " (the lead-in applies at the next restart)"}.`
          : `${name}: settings saved.`);
      onCreated();
      onClose();
    } catch (e) {
      setSubmitError((e as ApiError).message);
    } finally {
      setSubmitting(false);
    }
  };

  /** Several streams: apply the changed settings to each, then (`andStart`) start them all. */
  const saveMany = async (andStart: boolean) => {
    if (!many) return;
    setSubmitting(true);
    setSubmitError(null);
    const failed: string[] = [];
    try {
      if (changed) {
        for (const [i, s] of many.entries()) {
          setProgress(`Saving ${i + 1} of ${many.length}…`);
          try { await api.update(s.id, s.version, changes as Parameters<typeof api.update>[2]); }
          catch (e) { failed.push(`${s.name}: ${(e as ApiError).message}`); }
        }
      }
      if (failed.length === many.length) throw new Error(failed[0]);
      if (andStart) {
        setProgress(`Starting ${many.length}…`);
        const ids = many.filter((s) => !failed.some((f) => f.startsWith(`${s.name}:`))).map((s) => s.id);
        const r = await api.bulk(ids, "start", together && ids.length > 1);
        for (const x of r.results ?? []) if (!x.ok) failed.push(`#${x.id}: ${x.error}`);
      }
      toast(failed.length ? "bad" : "ok", failed.length
        ? `${many.length - failed.length} of ${many.length} done; ${failed[0]}`
        : andStart ? `Starting ${many.length} streams${together ? " together" : ""}${changed ? " with the new settings" : ""}.` : `Settings saved on ${many.length} streams.`);
      onCreated();
      onClose();
    } catch (e) {
      setSubmitError((e as Error).message);
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  };

  const submit = async () => {
    if (!body) return;
    if (many) { await saveMany(true); return; }
    if (edit) { await saveEdit(!editLive); return; }
    setSubmitting(true);
    setSubmitError(null);
    const made: Stream[] = [];
    try {
      // together: create them all stopped, then start them in one go (same instant, same frame)
      const atOnce = startNow && together && names.length > 1;
      for (const [i, n] of names.entries()) {
        if (names.length > 1) setProgress(`Creating ${i + 1} of ${names.length}…`);
        made.push(await api.create({ ...body, name: n, start_now: startNow && !atOnce, ...leadInBody(lead), ...(slot ? { slot_id: slot.id } : {}) }));
      }
      if (atOnce) {
        setProgress(`Starting ${made.length} together…`);
        const r = await api.bulk(made.map((m) => m.id), "start", true);
        const bad = (r.results ?? []).find((x) => !x.ok);
        if (bad) toast("bad", `${r.ok} of ${made.length} started; ${bad.error}`);
      }
      setCreated(made);
      onCreated();
    } catch (e) {
      const msg = (e as ApiError).message;
      if (made.length) { setCreated(made); onCreated(); toast("bad", `Created ${made.length} of ${names.length}: ${msg}`); }
      else setSubmitError(msg);
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  };

  if (created) {
    const urls = created.map((s) => addr.url(s.rtsp_url));
    return (
      <Modal title={created.length === 1 ? "Stream created" : `${created.length} streams created`} onClose={onClose}>
        <p className="text-sm text-fg">
          {!startNow ? <>{created.length === 1 ? <b>{created[0].name}</b> : "They"} {created.length === 1 ? "is" : "are"} created, not started: start {created.length === 1 ? "it" : "them"} on the Streams page when needed.</>
            : created.length === 1 ? <><b>{created[0].name}</b> is starting.</> : <>They are starting, one every 2 seconds.</>}{" "}
          Paste {created.length === 1 ? "this URL" : "these URLs"} into the Video Analytics portal as the camera's RTSP URL:
        </p>
        <div className="mt-3 max-h-64 space-y-1 overflow-y-auto rounded-md bg-slate-950 px-3 py-2 font-mono text-sm text-emerald-300">
          {created.map((s, i) => (
            <div key={s.id} className="flex items-center gap-2">
              <span className="flex-1 break-all" data-testid="created-url">{urls[i]}</span>
              {created.length === 1 && <CopyButton text={urls[i]} label="Copy URL" />}
            </div>
          ))}
        </div>
        {created.length > 1 && (
          <div className="mt-2 flex justify-end"><CopyButton text={urls.join("\n") + "\n"} label={`Copy all ${created.length} URLs`} /></div>
        )}
        {created.length === 1 && <LivePlayer streamId={created[0].id} className="mt-3" />}
        <p className="mt-3 text-xs text-muted">
          The edge can be pointed at the URL right away; if it connects before the first frame is published, the
          server holds the connection until the stream is live.
        </p>
        <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={onClose}>Done</button></div>
      </Modal>
    );
  }

  const title = many ? `Start ${many.length} streams` : slot ? `New stream · ${slot.title}` : edit ? (editLive ? `Settings · ${edit.name}` : `Start ${edit.name}`) : template ? "Clone stream" : "New stream";
  if (ready.length === 0) {
    return (
      <Modal title={title} onClose={onClose} wide>
        <WarnBox>No usable videos in the library yet. Upload one or copy files into the server folder, then press Refresh.</WarnBox>
      </Modal>
    );
  }

  const url = addr.url(config.rtsp_url_template.replace("{name}", names[0] ?? name));
  const plan = outputPlan(video, outputSize, config.output);
  const hasClock = !!config.features?.includes("clock_overlay");
  const sizeText = outputSize === "original"
    ? (video ? `${video.display_width ?? video.width}×${video.display_height ?? video.height} (as the file)` : "as the file")
    : outputSize === "standard" && config.output ? `${config.output.width}×${config.output.height}` : outputSize.replace("x", "×");
  const reencode = server?.ok ? server.output_mode !== "copy" : null;
  const tall = (video?.display_height ?? video?.height ?? 0) > 720;

  // what the footer says next to the button: why it is disabled, or that all is set
  const status: { tone: "muted" | "bad" | "ok"; text: string } =
    !video ? { tone: "muted", text: "Choose a video" }
      : nameError ? { tone: "bad", text: "Check the stream name" }
        : countError ? { tone: "bad", text: "Too many streams for the server's limit" }
          : rangeError ? { tone: "bad", text: "Check the start / end time" }
            : leadErr ? { tone: "bad", text: "Check the lead-in seconds (Advanced)" }
              : checking || !server ? { tone: "muted", text: "Checking with the server…" }
                : !server.ok ? { tone: "bad", text: "The server found a problem (see Summary)" }
                  : progress ? { tone: "muted", text: progress }
                    : many ? { tone: "ok", text: changed ? `Applies the changes to all ${many.length}, then starts them` : `Starts all ${many.length} with their own settings` }
                    : edit ? { tone: "ok", text: editLive ? (changed ? "Saving restarts the stream with these settings" : "No changes")
                      : changed ? "Starts with the changed settings" : "Starts with the same settings as before" }
                      : { tone: "ok", text: `Ready · ${count > 1 ? `${count} streams, ` : ""}${startNow ? (count > 1 ? (together ? "start together" : "start 2 s apart") : "starts at once") : "not started yet"}${reencode ? " · re-encoded" : " · sent as it is"}` };

  const setStartAt = (t: number) => setStart(t <= 0 ? "" : formatTime(t, false));
  const setEndAt = (t: number) => setEnd(dur !== null && t >= dur - 0.5 ? "" : formatTime(t, false));

  const summary = (
    <aside aria-label="Summary" className="space-y-3">
      <h3 className="text-sm font-semibold text-fg">Summary</h3>
      {wide && video && <FrameAt videoId={video.id} t={slider} />}
      <dl className="divide-y divide-line rounded-lg bg-surface-2/60 px-3 ring-1 ring-inset ring-line">
        <SummaryRow label="Plays">
          <span className="font-mono">{formatTime(st.seconds ?? 0, false)} → {en.seconds !== null ? formatTime(en.seconds, false) : formatTime(dur, false)}</span>
        </SummaryRow>
        {count > 1 && <SummaryRow label="Streams">{count} cameras, same video</SummaryRow>}
        <SummaryRow label="Repeat">{mode === "loop" ? "Loop forever" : "Play once"} · 1×</SummaryRow>
        <SummaryRow label="Picture">{sizeText}</SummaryRow>
        {hasClock && <SummaryRow label="Clock">{clock.on ? `On · ${clock.tz}` : "Off"}</SummaryRow>}
        <SummaryRow label="Lead-in">{LEAD_SHORT(lead)}</SummaryRow>
        <SummaryRow label="Server CPU">
          {reencode === null ? <span className="text-muted">…</span>
            : reencode ? <span className="text-amber-700 dark:text-amber-300">{tall ? "about 3–4 cores" : "about 1–2 cores"}</span>
              : <span className="text-emerald-700 dark:text-emerald-300">almost none</span>}
        </SummaryRow>
      </dl>

      <div className="rounded-lg bg-slate-950 p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">RTSP URL for the edge</div>
        <div className="mt-1 flex items-center gap-2">
          <span className="min-w-0 flex-1 break-all font-mono text-xs text-emerald-300">{url}</span>
          {!nameError && <CopyButton text={url} label="Copy" />}
        </div>
      </div>

      <div aria-live="polite" className="space-y-2">
        {checking && <div className="flex items-center gap-2 text-xs text-muted"><Spinner /> Checking with the server…</div>}
        {serverErrors.map((e, i) => <ErrorBox key={i}>{e.message}</ErrorBox>)}
        {server?.ok && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-900 dark:text-emerald-200" data-testid="preview">
            Will publish {server.output_mode === "copy" ? <Pill tone="ok">stream copy</Pill> : <Pill tone="warn">H.264 transcode</Pill>}{" "}
            from <b className="font-mono">{formatTime(server.effective_start_s)}</b> to{" "}
            <b className="font-mono">{formatTime(server.effective_end_s)}</b>
            {" "}({formatDuration(server.period_s)}{mode === "loop" ? ", looped" : ", once"}).
            {server.start_s !== null && server.effective_start_s !== null && Math.abs(server.start_s - server.effective_start_s) > 0.001 && (
              <div className="mt-1 text-xs text-emerald-800 dark:text-emerald-300">Start/end are aligned to the nearest earlier keyframe so every loop starts with a clean picture.</div>
            )}
          </div>
        )}
        {server?.warnings?.map((w, i) => <WarnBox key={i}>{w}</WarnBox>)}
        {submitError && <ErrorBox>{submitError}</ErrorBox>}
      </div>

    </aside>
  );

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <p aria-live="polite" data-testid="create-status"
        className={`mr-auto flex min-w-0 items-center gap-1.5 text-sm ${status.tone === "bad" ? "text-red-600 dark:text-red-400"
          : status.tone === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-muted"}`}>
        {status.tone === "ok" ? <CheckIcon className="h-4 w-4 shrink-0" /> : status.tone === "bad" ? <AlertIcon className="h-4 w-4 shrink-0" /> : null}
        <span className="truncate">{status.text}</span>
      </p>
      {(many ? many.length > 1 : !edit && startNow && count > 1) && (
        <label className="flex cursor-pointer items-center gap-1.5 text-sm" data-testid="start-together"
          title={"On: all of them start in the same instant, so every camera sends the same frame at the same moment.\n"
            + "Off: starts are kept 2 s apart, so the edge never gets the same frame from two cameras."}>
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={together} onChange={(e) => setTogether(e.target.checked)} />
          Start together <span className="hidden text-muted sm:inline">(same frame)</span>
        </label>
      )}
      {!edit && (
        <label className="flex cursor-pointer items-center gap-1.5 text-sm" title="Off: the streams are created stopped; start them later on the Streams page">
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} /> Start now
        </label>
      )}
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      {edit && !editLive && changed && (
        <button type="button" className="btn-secondary" disabled={!canSubmit} onClick={() => (many ? saveMany(false) : saveEdit(false))}
          title="Keep the new settings, leave the stream stopped">Save only</button>
      )}
      <button type="submit" form={formId} className="btn-primary" disabled={!canSubmit || (editLive && !changed)}>
        {submitting ? <Spinner /> : <PlayIcon className="h-3.5 w-3.5" />}{" "}
        {many ? (changed ? `Save & start ${many.length}` : `Start ${many.length}`)
          : edit ? (editLive ? "Save & restart" : changed ? "Save & start" : "Start")
          : startNow ? (count > 1 ? `Create & start ${count}` : <>Create &amp; start</>) : count > 1 ? `Create ${count}` : "Create"}
      </button>
    </div>
  );

  return (
    <Modal title={title} onClose={onClose} size="xl" footer={footer}
      subtitle={slot ? `For ${slot.analyticsName}: the new streams belong to this video card` : many ? "The first one's settings are shown: what you change applies to all of them, the rest stays as each has it"
        : edit ? (editLive ? "It is live: saving restarts it with these settings (viewers reconnect)"
        : "Its last settings are filled in: change anything, then start") : "Plays a library video on an RTSP URL, like a camera"}>
      <form id={formId} className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_21rem]"
        onSubmit={(e) => { e.preventDefault(); if (canSubmit) submit(); }}>
        <div className="min-w-0 space-y-7">
          <Section title="Video" aside={`${ready.length} in the library`}>
            <VideoPicker id="video" videos={ready} value={videoId}
              onChange={(id) => { setVideoId(id); setSlider(0); }}
              blocked={(v) => blockedShape(v, config.output) ? `not 16:9 (${SHAPE_TEXT[v.shape ?? "other"]})` : null} />
            {video && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="dialog-analytics">
                <span className="text-muted">Analytics:</span>
                {(liveVideo ?? video).analytics?.length
                  ? [...new Map((liveVideo ?? video).analytics!.map((a) => [a.id, a])).values()].map((a) => (
                    <span key={a.id} className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">{a.name}</span>))
                  : <span className="italic text-subtle">not in any analytics yet</span>}
                <TagButton videoIds={[video.id]} />
              </div>
            )}
            {video && video.compat_mode === "transcode" && (
              <WarnBox>{video.compat_reasons.join(" ")} It will be transcoded to H.264 (CPU cost).</WarnBox>
            )}
          </Section>

          {many ? (
            <Section title="Streams" aside={`${many.length} stopped`}>
              <p className="font-mono text-sm" data-testid="group-names">{many.map((s) => s.name).join(", ")}</p>
              {countError && <ErrorBox>{countError}</ErrorBox>}
            </Section>
          ) : (
          <Section title={edit ? "Stream name" : "Streams"}>
            <div className={edit ? "" : "grid gap-3 sm:grid-cols-[11rem_minmax(0,1fr)]"}>
              {!edit && (
                <div>
                  <label htmlFor="count" className="mb-1 block text-sm font-medium text-fg">How many cameras</label>
                  <select id="count" className={`input ${countError ? "input-error" : ""}`} value={count}
                    onChange={(e) => setCount(Number(e.target.value))} aria-describedby="count-help">
                    {STREAM_COUNTS.map((n) => <option key={n} value={n}>{n === 1 ? "1 stream" : `${n} streams`}</option>)}
                  </select>
                  <p id="count-help" className={`mt-1 text-xs ${countError ? "text-red-600 dark:text-red-400" : "text-muted"}`}>
                    {countError ?? (free !== null ? `Room for ${free} more on this server` : "Each is its own camera URL")}
                  </p>
                </div>
              )}
              <div className="min-w-0">
                <label className={edit ? "sr-only" : "mb-1 block text-sm font-medium text-fg"} htmlFor="name">
                  {count > 1 || slot ? "Name prefix" : "Stream name"}</label>
                <input id="name" className={`input font-mono ${nameError ? "input-error" : ""}`} value={name}
                  aria-invalid={!!nameError} aria-describedby="name-help" disabled={editLive}
                  title={editLive ? "Stop the stream to rename it (its RTSP URL changes)" : undefined}
                  onChange={(e) => { setName(e.target.value); setNameTouched(true); }} autoComplete="off" spellCheck={false} />
                <p id="name-help" className={`mt-1 text-xs ${nameError ? "text-red-600 dark:text-red-400" : "text-muted"}`} data-testid="name-help">
                  {nameError ?? (count > 1 || slot
                    ? <>Names: <span className="font-mono">{names.slice(0, 3).join(", ")}{names.length > 3 ? ` … ${names[names.length - 1]}` : ""}</span></>
                    : <>Becomes the end of the URL: <span className="font-mono">{url}</span></>)}
                </p>
              </div>
            </div>
          </Section>
          )}

          <Section title="What plays" aside={dur !== null ? `File length ${formatTime(dur, false)}` : undefined}>
            {video && dur !== null && (
              <div className="space-y-2">
                {!wide && <FrameAt videoId={video.id} t={slider} className="mx-auto max-w-sm" />}
                <Timeline videoId={video.id} duration={dur} start={st.seconds} end={en.seconds} playhead={slider}
                  onPlayhead={setSlider} onStart={setStartAt} onEnd={setEndAt} />
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted">Playhead <b className="font-mono text-fg">{formatTime(slider, false)}</b></span>
                  <button type="button" className="btn-secondary btn-xs" onClick={() => setStartAt(slider)}>Set as start</button>
                  <button type="button" className="btn-secondary btn-xs" onClick={() => setEndAt(slider)}>Set as end</button>
                  <span className="ml-auto text-subtle max-sm:hidden">Drag the blue handles, or type the times</span>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="start" className="mb-1 block text-sm font-medium text-fg">Start time</label>
                <input id="start" className={`input font-mono ${st.error ? "input-error" : ""}`} placeholder="00:00:00"
                  value={start} onChange={(e) => setStart(e.target.value)} />
                <p className="mt-1 text-xs text-muted">{st.error ?? (st.seconds !== null ? `= ${formatTime(st.seconds)}` : "from the beginning")}</p>
              </div>
              <div>
                <label htmlFor="end" className="mb-1 block text-sm font-medium text-fg">End time</label>
                <input id="end" className={`input font-mono ${en.error ? "input-error" : ""}`} placeholder={dur !== null ? formatTime(dur, false) : "end of file"}
                  value={end} onChange={(e) => setEnd(e.target.value)} />
                <p className="mt-1 text-xs text-muted">{en.error ?? (en.seconds !== null ? `= ${formatTime(en.seconds)}` : "to the end of the file")}</p>
              </div>
            </div>
            {rangeError && !st.error && !en.error && <ErrorBox>{rangeError}</ErrorBox>}
            {video && <ClipperButton videoId={video.id} start={st.seconds} end={en.seconds} builtIn={!!config.features?.includes("clipper")} />}
            <div className="flex flex-wrap items-center gap-3">
              <Segmented name="create-mode" ariaLabel="Playback" value={mode} onChange={setMode}
                options={[{ value: "loop", label: <span className="inline-flex items-center gap-1.5"><LoopIcon className="h-3.5 w-3.5" /> Loop</span> },
                  { value: "once", label: "Play once" }]} />
              <span className="text-xs text-subtle">
                {mode === "loop" ? "Plays the range again and again, forever" : "Plays the range one time, then the stream ends"} · speed 1× (fixed)
              </span>
            </div>
            {mixedModes && (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300" data-testid="mixed-modes">
                These streams differ now ({loops} loop, {many!.length - loops} play once): all {many!.length} will be set to {mode === "loop" ? "Loop" : "Play once"}.
              </p>
            )}
          </Section>

          <Section title="Output">
            <OutputSizeField out={config.output} video={video} value={outputSize} onChange={setOutputSize}
              isAdmin={!!isAdmin} idPrefix="create" />
            {plan !== "live" && <FastStartNotice video={video} checked={forceTranscode} onChange={setForceTranscode} />}
            <ClockField config={config} value={clock.on} tz={clock.tz} onChange={(on, tz) => setClock({ on, tz })} idPrefix="create" />
          </Section>

          <details className="group rounded-lg ring-1 ring-inset ring-line [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2.5 text-sm hover:bg-surface-2">
              <ChevronIcon className="h-4 w-4 text-muted transition-transform group-open:rotate-90" />
              <span className="font-medium text-fg">Advanced</span>
              <span className="truncate text-xs text-muted">Lead-in: {LEAD_SHORT(lead)} · {forceTranscode ? "always transcode" : "transcode only if needed"}</span>
            </summary>
            <div className="space-y-4 border-t border-line px-3 py-3">
              <div>
                <div className="mb-1 flex items-center gap-1.5 text-sm font-medium text-fg">Lead-in (before the video)
                  <Hint label="What the lead-in does">A short slate (black, the stream's name and a clock) published before
                    the video, so an edge that connects a little late still sees the video from its start.</Hint>
                </div>
                <LeadInFields value={lead} onChange={setLead} idPrefix="create-lead" />
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={forceTranscode} onChange={(e) => setForceTranscode(e.target.checked)} />
                <span>Always transcode to H.264 <span className="block text-xs text-muted">Normally only incompatible files are transcoded; this costs server CPU.</span></span>
              </label>
            </div>
          </details>

          {!wide && summary}
        </div>
        {wide && <div className="min-w-0"><div className="sticky top-4">{summary}</div></div>}
      </form>
    </Modal>
  );
}
