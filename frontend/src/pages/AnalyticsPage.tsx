import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { usePolling } from "../hooks/usePolling";
import { useRig } from "../hooks/useRigData";
import { useRtspAddress } from "../hooks/useRtspAddress";
import { formatBytes, formatDuration } from "../lib/format";
import { api, ApiError } from "../services/api";
import type { AnalyticsDetail, AnalyticsSlot, Stream, Video } from "../types/api";
import {
  ConfirmDialog, ErrorBox, Modal, MoreMenu, Pill, Skeleton, Spinner, StatusBadge, WarnBox, copyText, useToast,
} from "../components/common";
import { isVideoFile, useUploads } from "../components/UploadQueue";
import { codeTone } from "../components/Naming";
import { canControl, isProblem, queueText } from "../components/StreamsTable";
import { StreamSetControls } from "../components/BulkControls";
import { useCreateStream, useEditStream } from "../components/AppShell";
import { GoButton, leadText } from "../components/LeadIn";
import { videoProblems } from "../lib/libraryFilters";
import { copyLabel } from "../lib/copies";

/** The given videos and their converted copies (a copy plays the same video). */
function withCopiesOf(ids: Set<number>, videos: Video[] | null | undefined): Set<number> {
  const out = new Set(ids);
  for (const x of videos ?? []) if (x.copy_of != null && ids.has(x.copy_of)) out.add(x.id);
  return out;
}
import { blockedShape, SHAPE_TEXT } from "../components/CreateStreamDialog";
import {
  CameraIcon, CopyIcon, DownloadIcon, EditIcon, EyeIcon, FilmIcon, MonitorIcon, SearchIcon, TrashIcon, UploadIcon,
} from "../components/icons";

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "camera";

/** One analytics (e.g. People › PPE): its videos and the RTSP streams running them.
 * Upload (or drop) videos straight onto the page: they go into the shared library and are added here. */
export function AnalyticsPage() {
  const addr = useRtspAddress();
  const id = Number(useParams().id);
  const { user, refreshAnalytics, refreshStreams, refreshVideos, streams: rigStreams, videos: rigVideos } = useRig();
  const toast = useToast();
  const { enqueue } = useUploads();
  const { data, error, loading, refresh } = usePolling(() => api.analytics(id), 2000, [id]);
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const changed = () => { refresh(); refreshAnalytics(); refreshStreams(); refreshVideos(); };
  // streams of this analytics' videos made elsewhere (no card): counted here too, as on the Streams page
  const viaVideo = useMemo(() => {
    if (!data || !rigStreams) return [];
    const ids = new Set(data.slots.flatMap((sl) => sl.streams.map((x) => x.id)));
    const vids = withCopiesOf(new Set(data.slots.map((sl) => sl.video?.id).filter((x): x is number => x != null)), rigVideos);
    return rigStreams.filter((x) => x.slot_id == null && x.video_id != null && vids.has(x.video_id) && !ids.has(x.id));
  }, [data, rigStreams, rigVideos]);
  const totals = data ? {
    streams: data.streams + viaVideo.length,
    running: data.running + viaVideo.filter((x) => x.status === "RUNNING").length,
    viewers: data.viewers + viaVideo.reduce((n, x) => n + (x.runtime?.viewer_count ?? 0), 0),
    problems: data.problems + viaVideo.filter(isProblem).length,
  } : null;
  // the old "Streams" tab: its streams are started/stopped on the Streams page now
  const [params] = useSearchParams();
  const oldStreamsTab = params.get("tab") === "streams";

  /** Add library videos to this analytics (each once; repeats are skipped by the server). */
  const addVideos = async (ids: number[], label: string) => {
    try {
      const r = await api.assignVideos(ids, [id]);
      toast("ok", r.created.length ? `${label} added to ${data?.name ?? "this analytics"}.` : `${label} is already here.`);
      changed();
    } catch (e) {
      toast("bad", (e as ApiError).message);
    }
  };
  /** Upload files into the shared library and add each one here when it finishes. */
  const uploadFiles = (files: File[]) => {
    const vids = files.filter(isVideoFile);
    if (!vids.length) { toast("bad", "Those are not video files."); return; }
    if (vids.length < files.length) toast("info", `${files.length - vids.length} non-video file(s) skipped.`);
    for (const f of vids) {
      setUploading((u) => [...u, f.name]);
      const done = () => setUploading((u) => { const i = u.indexOf(f.name); return i < 0 ? u : [...u.slice(0, i), ...u.slice(i + 1)]; });
      // the queue checks the CONTENT first: a video already in the library is added here instead of uploaded again
      enqueue([f], async (video: Video) => { done(); await addVideos([video.id], video.filename); },
        (message) => { done(); if (message !== "Upload cancelled.") toast("bad", `${f.name}: ${message}`); },
        { what: data?.code ?? undefined },
        (same) => { done(); addVideos([same.id], `${same.filename} (already in the library)`); });
    }
  };
  const onDrop = (e: DragEvent) => {
    if (!user.can_write) return;
    e.preventDefault();
    (e.nativeEvent as globalThis.DragEvent & { rigHandled?: boolean }).rigHandled = true;
    setOver(false);
    uploadFiles(Array.from(e.dataTransfer.files));
  };

  if (oldStreamsTab) return <Navigate to={`/streams?analytics=${id}`} replace />;
  if (loading && !data) return <PageSkeleton />;
  if (error && !data) return <ErrorBox>{error.message}</ErrorBox>;
  if (!data) return null;

  const copyAll = async () => {
    try {
      const txt = await api.analyticsUrls(id, "txt", addr.param);
      if (!txt.trim()) { toast("info", "No streams yet."); return; }
      if (await copyText(txt)) toast("ok", `Copied ${txt.trim().split("\n").length} RTSP URL(s).`);
    } catch (e) {
      toast("bad", (e as ApiError).message);
    }
  };

  const inHere = new Set(data.slots.map((s) => s.video?.id).filter((x): x is number => x != null));
  return (
    <div className={`space-y-5 rounded-xl ${over ? "outline-dashed outline-2 outline-offset-4 outline-brand" : ""}`}
      onDragOver={(e) => { if (user.can_write && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }} onDrop={onDrop}>
      <input ref={fileInput} type="file" multiple className="hidden" accept="video/*,.mkv,.ts,.mts,.m2ts"
        data-testid="analytics-upload-input"
        onChange={(e) => { uploadFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      <Header data={data} canWrite={user.can_write} onSaved={changed} />
      {user.can_write && (
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" onClick={() => fileInput.current?.click()}><UploadIcon /> Upload video</button>
          <button className="btn-secondary" onClick={() => setPicking(true)}><FilmIcon /> Add from shared library</button>
          <span className="text-xs text-muted">or drop video files anywhere on this page. Uploads also appear in the shared library.</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Stat label="Videos" value={data.slots.length} />
        <Stat label="Streams" value={totals!.streams} />
        <Stat label="Live" value={totals!.running} tone={totals!.running ? "ok" : undefined} />
        <Stat label="Viewers" value={totals!.viewers} />
        {totals!.problems > 0 && <Stat label="Need attention" value={totals!.problems} tone="bad" />}
        <div className="ml-auto flex flex-wrap gap-2">
          <Link className="btn-secondary" to={`/library?analytics=${data.id}`} title="The library, showing only this analytics' videos">
            <FilmIcon /> In library
          </Link>
          {totals!.streams > 0 && (
            <Link className="btn-secondary" to={`/streams?analytics=${data.id}`} title={`Start, stop or restart the streams of ${data.name}`}>
              <CameraIcon /> Manage streams
            </Link>
          )}
          {data.streams > 0 && (
            <>
              <button className="btn-secondary" onClick={copyAll}>Copy all URLs</button>
              <a className="btn-secondary" href={`/api/analytics/${id}/urls?format=csv${addr.param ? `&host=${encodeURIComponent(addr.param)}` : ""}`} download={`${slugify(data.name)}-rtsp.csv`}>
                <DownloadIcon /> CSV
              </a>
            </>
          )}
        </div>
      </div>

      {data.slots.length === 0 && uploading.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center" data-testid="analytics-empty">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand"><FilmIcon className="h-6 w-6" /></span>
          <div>
            <div className="font-semibold">No videos for {data.name} yet</div>
            <p className="mt-1 max-w-md text-sm text-muted">
              {user.can_write
                ? "Upload a video (or drop it here), or add one that is already in the shared library. Then run RTSP streams from it."
                : "An operator or admin can upload videos for this analytics."}
            </p>
          </div>
          {user.can_write && (
            <div className="flex flex-wrap justify-center gap-2">
              <button className="btn-primary" onClick={() => fileInput.current?.click()}><UploadIcon /> Upload video</button>
              <button className="btn-secondary" onClick={() => setPicking(true)}><FilmIcon /> Add from shared library</button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          <h2 className="sr-only">Videos of {data.name}</h2>
          {data.slots.map((sl) => (
            <SlotCard key={sl.id} slot={sl} analyticsName={data.name} code={data.code ?? undefined} canWrite={user.can_write} onChanged={changed}
              taken={new Set(data.slots.filter((o) => o.id !== sl.id).map((o) => o.video?.id).filter((x): x is number => x != null))} />
          ))}
          {uploading.map((name, i) => (
            <div key={`${name}-${i}`} className="card relative min-h-[12rem] overflow-hidden" data-testid="analytics-uploading">
              <UploadingOverlay name={name} />
            </div>
          ))}
        </div>
      )}

      {picking && (
        <PickVideoDialog current={null} exclude={inHere} onClose={() => setPicking(false)}
          onUpload={() => { setPicking(false); fileInput.current?.click(); }}
          onPick={(v) => { setPicking(false); addVideos([v.id], v.filename); }} />
      )}
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-5 w-96" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-64" />)}</div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "ok" | "bad" }) {
  const color = tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : tone === "bad" ? "text-red-600 dark:text-red-400" : "";
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm">
      <span className="text-muted">{label}</span> <b className={`tabular-nums ${color}`}>{value}</b>
    </div>
  );
}

function Header({ data, canWrite, onSaved }: { data: AnalyticsDetail; canWrite: boolean; onSaved: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [desc, setDesc] = useState(data.description ?? "");
  useEffect(() => { if (!editing) setDesc(data.description ?? ""); }, [data.description, editing]);
  const save = async () => {
    try {
      await api.updateAnalytics(data.id, { description: desc });
      setEditing(false);
      onSaved();
    } catch (e) {
      toast("bad", (e as ApiError).message);
    }
  };
  return (
    <div>
      <nav className="text-sm text-muted" aria-label="Breadcrumb">
        <Link to="/" className="hover:text-brand hover:underline">Insights</Link> › {data.category.name} ›
      </nav>
      <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
        {data.name}
        {data.code && (
          <span className={`rounded-md px-2 py-0.5 font-mono text-sm font-bold ring-1 ring-inset ${codeTone(data.code)}`}
            title={`Videos for this analytics are named ${data.code}_WHERE_NN (see Naming guide)`}>{data.code}</span>
        )}
      </h1>
      {editing ? (
        <div className="mt-2 max-w-2xl space-y-2">
          <textarea className="input min-h-[4rem]" value={desc} onChange={(e) => setDesc(e.target.value)} autoFocus
            placeholder="What this analytics detects, which edge runs it, notes for the team" aria-label="Description" />
          <div className="flex gap-2">
            <button className="btn-primary btn-xs" onClick={save}>Save</button>
            <button className="btn-secondary btn-xs" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <p className="mt-1 max-w-3xl text-sm text-muted">
          {data.description || (canWrite ? <span className="italic text-subtle">No description yet.</span> : null)}
          {canWrite && (
            <button className="btn-ghost btn-xs ml-1 align-middle" onClick={() => setEditing(true)} aria-label="Edit description">
              <EditIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ video card
function SlotCard({ slot, analyticsName, code, canWrite, onChanged, taken }: {
  slot: AnalyticsSlot; analyticsName: string; code?: string; canWrite: boolean; onChanged: () => void;
  /** videos on this analytics' other cards: Replace video does not offer them (one card per video) */
  taken?: Set<number>;
}) {
  const toast = useToast();
  const { enqueue } = useUploads();
  const { config, streams: allStreams, user, videos: allVideos } = useRig();
  const editStreams = useEditStream();
  // the same streams from the app-wide list (fresher, and what Start all / Stop all act on)
  // also the streams of this card's video made elsewhere (New stream, Add streams, the Library): they have no card,
  // and belong to every analytics their video is tagged with (lib/streamAnalytics)
  const slotStreams = useMemo(() => {
    const ids = new Set(slot.streams.map((s) => s.id));
    const vid = slot.video?.id;
    const fresh = (allStreams ?? []).filter((s) => ids.has(s.id));
    const linked = fresh.length === ids.size ? fresh : slot.streams;
    // its converted copies (720p, H.264, 16:9) are the same video
    const vids = vid == null ? new Set<number>() : withCopiesOf(new Set([vid]), allVideos);
    const viaVideo = (allStreams ?? []).filter((s) => s.slot_id == null && s.video_id != null && vids.has(s.video_id) && !ids.has(s.id));
    return [...linked, ...viaVideo];
  }, [slot.streams, slot.video, allStreams, allVideos]);
  const viaCount = slotStreams.length - slot.streams.length;
  const controllable = slotStreams.filter((s) => canControl(s, user));
  const fileInput = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<null | "edit" | "pick" | "remove">(null);
  const createStream = useCreateStream();
  const [uploading, setUploading] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const v = slot.video;

  const attachUpload = (files: File[]) => {
    const f = files.find(isVideoFile);
    if (!f) { toast("bad", "That is not a video file."); return; }
    setUploading(f.name);
    enqueue([f], async (video: Video) => {
      setUploading(null);
      await api.updateSlot(slot.id, { video_id: video.id });
      toast("ok", `${video.filename} attached to '${slot.title}'.`);
      onChanged();
    }, (message) => {
      setUploading(null);
      if (message !== "Upload cancelled.") toast("bad", `${f.name}: ${message}`);
    }, { what: code }, (same) => {
      // same content already in the library (any name): use it instead of uploading again
      setUploading(null);
      api.updateSlot(slot.id, { video_id: same.id })
        .then(() => { toast("ok", `Attached '${same.filename}' to '${slot.title}'.`); onChanged(); })
        .catch((e) => toast("bad", (e as ApiError).message));
    });
  };
  // Only an empty (older) card takes a dropped file itself; on a card with a video the drop goes to the
  // page, which adds the file to this analytics as a new card instead of replacing this one.
  const takesDrop = canWrite && !v;
  const onDrop = (e: DragEvent) => {
    if (!takesDrop) return;
    e.preventDefault();
    e.stopPropagation();
    (e.nativeEvent as globalThis.DragEvent & { rigHandled?: boolean }).rigHandled = true;
    setOver(false);
    attachUpload(Array.from(e.dataTransfer.files));
  };

  return (
    <div className={`card flex flex-col overflow-hidden transition-shadow ${over ? "ring-2 ring-brand" : ""}`}
      onDragOver={(e) => { if (takesDrop) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
      onDragLeave={() => setOver(false)} onDrop={onDrop}>
      <input ref={fileInput} type="file" className="hidden" accept="video/*,.mkv,.ts,.mts,.m2ts"
        onChange={(e) => { attachUpload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      {/* media */}
      {v ? (
        <div className="relative aspect-video shrink-0 overflow-hidden bg-slate-900" data-testid="slot-thumb">
          {/* fixed 16:9 box: portrait thumbnails are pillarboxed, so cards keep the same height */}
          {v.thumbnail_url
            ? <img src={v.thumbnail_url} alt="" className="absolute inset-0 h-full w-full object-contain" loading="lazy" />
            : <div className="flex h-full items-center justify-center text-slate-500"><FilmIcon className="h-8 w-8" /></div>}
          <div className="absolute bottom-2 left-2 flex gap-1">
            <span className="rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white">{formatDuration(v.duration_s)}</span>
            {v.width && <span className="rounded bg-black/70 px-1.5 py-0.5 text-xs text-white">{v.width}×{v.height}</span>}
          </div>
          {uploading && <UploadingOverlay name={uploading} />}
        </div>
      ) : (
        <div className="relative flex aspect-video flex-col items-center justify-center gap-2 border-b border-dashed border-line bg-surface-2 px-4 text-center">
          <UploadIcon className="h-6 w-6 text-subtle" />
          <div className="text-sm text-muted">{canWrite ? "Drop a video here, or" : "No video yet"}</div>
          {canWrite && (
            <div className="flex flex-wrap justify-center gap-2">
              <button className="btn-primary btn-xs" onClick={() => fileInput.current?.click()}><UploadIcon className="h-3.5 w-3.5" /> Upload from this device</button>
              <button className="btn-secondary btn-xs" onClick={() => setDialog("pick")}>Choose from library</button>
            </div>
          )}
          {uploading && <UploadingOverlay name={uploading} />}
        </div>
      )}

      {/* text */}
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div>
          <div className="flex items-start gap-2">
            <h3 className="min-w-0 flex-1 truncate font-semibold leading-snug" title={slot.title}>{slot.title}</h3>
            {canWrite && (
              <MoreMenu label={`More for ${slot.title}`} items={[
                { label: slot.description ? "Edit title and notes" : "Add notes", icon: <EditIcon className="h-4 w-4" />, onClick: () => setDialog("edit") },
                { label: "Replace video", icon: <FilmIcon className="h-4 w-4" />, onClick: () => setDialog("pick") },
                { label: "Remove from this analytics", icon: <TrashIcon className="h-4 w-4" />, danger: true, onClick: () => setDialog("remove"),
                  title: "The video stays in the shared library" },
              ]} />
            )}
          </div>
          {slot.description && <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-muted" title={slot.description}>{slot.description}</p>}
          {v && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <span className="min-w-0 max-w-full truncate font-mono" title={v.rel_path}>{v.filename}</span>
              <span>{v.video_codec?.toUpperCase()}{v.fps ? ` ${Math.round(v.fps * 100) / 100} fps` : ""} · {formatBytes(v.size_bytes)}</span>
              {videoProblems(v).length > 0 && <Pill tone="warn" title={videoProblems(v).map((x) => x.text).join("\n")}>
                {videoProblems(v).length === 1 ? videoProblems(v)[0].short : `${videoProblems(v).length} issues`}</Pill>}
              {v.compat_mode === "reject" && <Pill tone="bad" title={v.compat_reasons.join("; ")}>not supported</Pill>}
              {v.status !== "READY" && <Pill tone="bad" title={v.error ?? ""}>{v.status.toLowerCase()}</Pill>}
            </div>
          )}
        </div>

        {/* streams */}
        {slotStreams.length > 0 && (
          <>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-subtle">
                {slotStreams.length} stream{slotStreams.length === 1 ? "" : "s"}
              </span>
              <Link to={`/streams?analytics=${slot.analytics_id}`} className="ml-auto text-xs text-brand hover:underline"
                title="Each stream's own Start / Stop / Restart and settings are on the Streams page">Manage on Streams →</Link>
            </div>
            {canWrite && controllable.length > 0 && (
              <div data-testid="slot-controls">
                <StreamSetControls streams={controllable} allLabels showRestart together of={slot.title} label={`the streams of ${slot.title}`}
                  onStart={(stopped) => editStreams(stopped.length === 1 ? stopped[0] : stopped)} />
              </div>
            )}
            <ul className="divide-y divide-line rounded-lg border border-line">
              {slotStreams.map((s) => <StreamRow key={s.id} s={s} canWrite={canWrite} onChanged={onChanged} cardVideo={v} />)}
            </ul>
          </>
        )}

        {canWrite && v && (blockedShape(v, config.output) ? (
          <div className="mt-auto space-y-1.5" data-testid="slot-not-16-9">
            {v.copy_16x9_id ? (
              <button className="btn-primary w-full" onClick={async () => {
                try {
                  await api.updateSlot(slot.id, { video_id: v.copy_16x9_id! });
                  toast("ok", "Now using the 16:9 copy.");
                  onChanged();
                } catch (e) { toast("bad", (e as ApiError).message); }
              }}><FilmIcon /> Use the 16:9 copy</button>
            ) : (
              <Link className="btn-secondary w-full" to={`/library?analytics=${slot.analytics_id}`}>
                <FilmIcon /> Make a 16:9 copy in the library
              </Link>
            )}
            <p className="text-xs text-muted">Not 16:9 ({SHAPE_TEXT[v.shape ?? "other"]}): streams must be 16:9.</p>
          </div>
        ) : (
          <div className="mt-auto pt-1">
            <button className={slot.streams.length ? "btn-secondary btn-xs" : "btn-primary btn-xs"} disabled={v.status !== "READY" || v.compat_mode === "reject"}
              onClick={() => createStream(v.id, undefined, { id: slot.id, title: slot.title, analyticsName, prefix: slugify(analyticsName) })} title={slot.streams.length ? "Another RTSP camera from this video" : "Publish this video as an RTSP camera"}>
              <CameraIcon className="h-3.5 w-3.5" /> New stream
            </button>
          </div>
        ))}
      </div>

      {dialog === "edit" && (
        <SlotDialog title="Edit title and notes" initialTitle={slot.title} initialDescription={slot.description ?? ""}
          onClose={() => setDialog(null)}
          onSave={async (title, description) => {
            await api.updateSlot(slot.id, { title, description });
            setDialog(null);
            onChanged();
          }} />
      )}
      {dialog === "pick" && (
        <PickVideoDialog current={v?.id ?? null} exclude={taken} onClose={() => setDialog(null)}
          note={slot.streams.length > 0 ? <>This card has {slot.streams.length} stream{slot.streams.length === 1 ? "" : "s"}. They keep playing
            {" "}<b>{v?.filename ?? "their video"}</b>: to change what they play, use each stream's Settings on the Streams page.</> : undefined}
          onUpload={() => { setDialog(null); fileInput.current?.click(); }}
          onPick={async (video) => {
            try {
              await api.updateSlot(slot.id, { video_id: video.id });
              setDialog(null);
              onChanged();
            } catch (e) {
              toast("bad", (e as ApiError).message);
            }
          }} />
      )}
      {dialog === "remove" && (
        slot.streams.length > 0 ? (
          <ConfirmDialog title="Delete its streams first (on the Streams page)" confirmLabel="OK" onConfirm={() => setDialog(null)} onCancel={() => setDialog(null)}
            message={<>'{slot.title}' still has {slot.streams.length} stream(s). Delete them first, so no edge loses its
              camera by accident. The video itself stays in the library either way.</>} />
        ) : (
          <ConfirmDialog title={`Remove '${slot.title}' from ${analyticsName}?`} confirmLabel="Remove" danger onCancel={() => setDialog(null)}
            message={<>It is no longer listed under this analytics (its notes are removed). The video stays in the shared library and in any other analytics.
              {viaCount > 0 && <p className="mt-2 font-medium text-amber-700 dark:text-amber-300">{viaCount} stream{viaCount === 1 ? "" : "s"} of this
                video made elsewhere (New stream, Add streams, the Library) will no longer be listed under {analyticsName}.</p>}</>}
            onConfirm={async () => {
              setDialog(null);
              try { await api.deleteSlot(slot.id); onChanged(); } catch (e) { toast("bad", (e as ApiError).message); }
            }} />
        )
      )}
    </div>
  );
}

function UploadingOverlay({ name }: { name: string }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface/85 px-4 text-center text-sm">
      <Spinner />
      <div className="max-w-full truncate">Uploading <b>{name}</b>…</div>
      <div className="text-xs text-muted">Progress is shown in the Uploads panel. It is added here and to the shared library when it finishes.</div>
    </div>
  );
}

/** One stream of a video: status, viewers, URL. Starting, stopping and deleting happen on the Streams page. */
function StreamRow({ s, canWrite, onChanged, cardVideo }: { s: Stream; canWrite: boolean; onChanged: () => void; cardVideo?: Video | null }) {
  const addr = useRtspAddress();
  const toast = useToast();
  const { videos } = useRig();
  const rt = s.runtime;
  // the card shows one video; a stream may play its converted copy (or, after Replace video, the old one)
  const plays = cardVideo && s.video_id != null && s.video_id !== cardVideo.id ? (videos ?? []).find((x) => x.id === s.video_id) ?? null : null;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5 text-sm">
      <StatusBadge status={s.status} title={s.status_detail ?? s.last_error} />
      <Link to={`/streams/${s.id}`} className="min-w-0 truncate font-mono font-medium hover:text-brand" title={s.name}>{s.name}</Link>
      <span className="flex items-center gap-1 text-xs text-muted" title={`${rt.viewer_count} edge/RTSP viewer(s) now · peak today ${rt.viewer_peak_today}`}>
        <EyeIcon className="h-3.5 w-3.5" />{rt.viewer_count}
      </span>
      {rt.preview_watchers > 0 && (
        <span className="flex items-center gap-1 text-xs text-subtle" title="Watching the preview in the dashboard (not counted as viewers)">
          <MonitorIcon className="h-3.5 w-3.5" />{rt.preview_watchers}
        </span>
      )}
      {plays && (
        <span className="text-xs text-subtle" title={`Plays ${plays.filename}`} data-testid="plays-other">
          {plays.copy_of === cardVideo!.id ? copyLabel(plays) : <>plays <span className="font-mono">{plays.filename}</span></>}
        </span>
      )}
      {s.status === "STOPPED" && s.last_stop_at && <span className="text-xs text-subtle">stopped {formatSince(s.last_stop_at)}</span>}
      {leadText(s) && <span className="text-xs text-sky-700 dark:text-sky-300" title="The slate is on the URL; the video follows">{leadText(s)}</span>}
      {leadText(s) && canWrite && <GoButton s={s} onDone={onChanged} />}
      {queueText(s) && <span className="text-xs text-blue-700 dark:text-blue-300" title="Camera starts are kept 2 s apart">{queueText(s)}</span>}
      {rt.spacing_warning && <span className="text-xs text-amber-700 dark:text-amber-300" title={rt.spacing_warning}>clip too short for 2 s spacing</span>}
      <div className="ml-auto flex shrink-0 items-center">
        <button className="btn-ghost btn-xs" title={`Copy ${addr.url(s.rtsp_url)}`} aria-label={`Copy URL of ${s.name}`}
          onClick={async () => { if (await copyText(addr.url(s.rtsp_url))) toast("ok", "RTSP URL copied."); }}>
          <CopyIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </li>
  );
}

function formatSince(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days >= 1) return `${days} day${days > 1 ? "s" : ""} ago`;
  return `at ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

// ------------------------------------------------------------------ dialogs
function SlotDialog({ title, initialTitle = "", initialDescription = "", onClose, onSave }: {
  title: string; initialTitle?: string; initialDescription?: string; onClose: () => void;
  onSave: (title: string, description: string) => Promise<void>;
}) {
  const [t, setT] = useState(initialTitle);
  const [d, setD] = useState(initialDescription);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try { await onSave(t.trim(), d.trim()); } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor="slot-title">Title</label>
          <input id="slot-title" className="input" value={t} onChange={(e) => setT(e.target.value)} autoFocus
            placeholder="e.g. Warehouse gate, day shift" />
        </div>
        <div>
          <label className="label" htmlFor="slot-desc">Notes</label>
          <textarea id="slot-desc" className="input min-h-[6rem]" value={d} onChange={(e) => setD(e.target.value)}
            placeholder="Scene, camera angle, time of day, what the analytics should detect, expected events" />
        </div>
        {err && <ErrorBox>{err}</ErrorBox>}
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!t.trim() || busy} onClick={save}>{busy && <Spinner />} Save</button>
        </div>
      </div>
    </Modal>
  );
}

function PickVideoDialog({ current, exclude, onClose, onPick, onUpload, note }: {
  current: number | null; exclude?: Set<number>; onClose: () => void; onPick: (v: Video) => void; onUpload: () => void;
  note?: ReactNode;
}) {
  const { videos, system } = useRig();
  const [q, setQ] = useState("");
  const free = system?.disks?.videos?.free;
  const list = (videos ?? []).filter((v) => v.filename.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Choose a video from the shared library" onClose={onClose} wide>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-subtle" />
          <input className="input pl-8" placeholder="Search the library" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        </div>
        <button className="btn-secondary" onClick={onUpload}><UploadIcon /> Upload from this device</button>
      </div>
      {note && <div className="mt-2"><WarnBox>{note}</WarnBox></div>}
      {free !== undefined && <p className="mt-2 text-xs text-muted">Free space on the server: {formatBytes(free)}</p>}
      <ul className="mt-3 max-h-[60vh] divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {list.length === 0 && <li className="p-4 text-sm text-muted">No videos match.</li>}
        {list.map((v) => {
          const here = !!exclude?.has(v.id);
          const usable = v.status === "READY" && v.compat_mode !== "reject" && !here;
          return (
            <li key={v.id}>
              <button className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-2 disabled:opacity-50"
                disabled={!usable} onClick={() => onPick(v)}>
                <div className="h-12 w-20 shrink-0 overflow-hidden rounded bg-slate-900">
                  {v.thumbnail_url && <img src={v.thumbnail_url} alt="" className="h-full w-full object-cover" loading="lazy" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{v.filename}</div>
                  <div className="text-xs text-muted">{formatDuration(v.duration_s)} · {v.width}×{v.height} · {v.video_codec} · {formatBytes(v.size_bytes)}</div>
                </div>
                {v.id === current && <Pill tone="info">current</Pill>}
                {here && <Pill tone="info">already here</Pill>}
                {!usable && !here && <Pill tone="bad">{v.status !== "READY" ? v.status.toLowerCase() : "not supported"}</Pill>}
              </button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
