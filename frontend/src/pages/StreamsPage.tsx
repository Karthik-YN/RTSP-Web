import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePolling } from "../hooks/usePolling";
import { api } from "../services/api";
import { formatTime } from "../lib/format";
import { useRig } from "../hooks/useRigData";
import { useCreateStream, useEditStream } from "../components/AppShell";
import { Skeleton, StatusBadge } from "../components/common";
import { CameraIcon, EyeIcon, AlertIcon, ServerIcon, PlusIcon, FilmIcon } from "../components/icons";
import { isProblem, lastUsed, StreamsTable, upText } from "../components/StreamsTable";
import { isStreamLive } from "../components/BulkControls";
import type { Stream } from "../types/api";

/**
 * Streams: every stream ever created, live or stopped. The only page that creates, starts, stops,
 * restarts and deletes streams (Insights and the Library link here).
 */
export function StreamsPage() {
  const rig = useRig();
  const navigate = useNavigate();
  const create = useCreateStream();
  const edit = useEditStream();
  const list = rig.streams ?? [];
  const groups = usePolling(api.groups, 5000);
  const canWrite = rig.user.can_write;
  useEffect(() => { document.title = "Streams · RTSP Studio"; }, []);

  // ?new=<videoId>: "New stream" from a Library video opens the dialog here, with that video picked
  const [params, setParams] = useSearchParams();
  const newFor = params.get("new");
  useEffect(() => {
    if (newFor === null || !rig.streams) return;
    const next = new URLSearchParams(params);
    next.delete("new");
    setParams(next, { replace: true });
    if (!canWrite) return;
    const id = Number(newFor);
    create(Number.isInteger(id) && id > 0 ? id : undefined);
  }, [newFor, rig.streams, canWrite, create, params, setParams]);

  // N: new stream (not while typing or in a dialog)
  useEffect(() => {
    if (!canWrite) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest?.("input, textarea, select, [role=dialog]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "n") { e.preventDefault(); create(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canWrite, create]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Streams</h1>
          <p className="text-sm text-muted">One tile per video, with every stream that plays it, live or stopped. Start, stop
            and restart them here; Start on a stopped stream opens its settings first.</p>
        </div>
        {canWrite && (
          <button className="btn-primary whitespace-nowrap" onClick={() => create()} title="New stream (N)">
            <PlusIcon /> New stream
            <span className="kbd hidden border-white/30 bg-white/15 text-white sm:inline">N</span>
          </button>
        )}
      </div>

      <StreamsSummary />
      {list.length > 0 && <RecentStreams streams={list} onOpen={(s) => navigate(`/streams/${s.id}`)} />}

      {rig.streamsLoading && !rig.streams ? (
        <div className="grid gap-3 xl:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36" />)}</div>
      ) : list.length === 0 ? (
        <GettingStarted canWrite={rig.user.can_write} hasVideos={(rig.videos?.length ?? 0) > 0}
          onLibrary={() => navigate("/library")} onCreate={() => create()} />
      ) : (
        <StreamsTable streams={list} user={rig.user} onSelect={(s) => navigate(`/streams/${s.id}`)}
          onChanged={rig.refreshStreams} mediamtxDown={rig.mediamtx?.state === "DOWN"}
          groups={groups.data ?? []} onGroupsChanged={groups.refresh}
          onEdit={canWrite ? edit : undefined} onAdd={canWrite ? (id) => create(id) : undefined}
          onClone={(s) => s.video_id && create(s.video_id, {
            videoId: s.video_id, name: s.name, mode: s.playback_mode, forceTranscode: s.force_transcode,
            clock: s.clock, clockTz: s.clock_tz,
            start: formatTime(s.start_offset_s, true), end: s.end_offset_s !== null ? formatTime(s.end_offset_s, true) : "",
          })} />
      )}
    </div>
  );
}

/**
 * One line with the same numbers the Overview shows as cards (live, needs attention, viewers, capacity).
 * Its own component: CPU/capacity updates redraw this line only, not the stream list.
 */
function StreamsSummary() {
  const { streams, system } = useRig();
  const list = streams ?? [];
  const live = list.filter((s) => s.status === "RUNNING").length;
  const problems = list.filter(isProblem).length;
  const cap = system?.streams;
  const full = cap && cap.desired_running >= cap.max_active;
  const item = "inline-flex items-center gap-1.5 whitespace-nowrap";
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted" data-testid="streams-summary">
      <span className={item}><CameraIcon className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
        <b className="tabular-nums text-fg">{streams ? live : "–"}</b> live of {list.length}</span>
      <span className={item}><AlertIcon className={`h-4 w-4 ${problems ? "text-red-600" : ""}`} />
        <b className={`tabular-nums ${problems ? "text-red-600 dark:text-red-400" : "text-fg"}`}>{streams ? problems : "–"}</b> need attention</span>
      <span className={item} title="RTSP readers (edges)"><EyeIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        <b className="tabular-nums text-fg">{system ? system.viewers ?? "?" : "–"}</b> viewers</span>
      <span className={item} title="Streams set to run / the server's limit · live transcodes / their limit">
        <ServerIcon className={`h-4 w-4 ${full ? "text-red-600" : "text-violet-600 dark:text-violet-400"}`} />
        capacity <b className={`tabular-nums ${full ? "text-red-600" : "text-fg"}`}>{cap ? `${cap.desired_running}/${cap.max_active}` : "–"}</b>
        {cap && <span className="text-subtle">· {cap.transcoding}/{cap.max_transcode} transcoding</span>}</span>
    </div>
  );
}

const RECENT_MS = 24 * 3600 * 1000;
const RECENT_MAX = 8;

/**
 * The streams used in the last 24 h (created, started or stopped; with login: the ones you made first), live
 * ones first, each with when it started or stopped: coming back to the page, you see at once which of yours
 * are running and since when, without looking through every analytics.
 */
function RecentStreams({ streams, onOpen }: { streams: Stream[]; onOpen: (s: Stream) => void }) {
  const { user } = useRig();
  const now = Date.now();
  const me = user.auth_enabled ? user.username : null;
  const recent = streams.filter((s) => lastUsed(s) >= now - RECENT_MS);
  const mine = me ? recent.filter((s) => s.created_by === me || s.owner === me) : [];
  const pick = (mine.length ? mine : recent).sort((x, y) => Number(isStreamLive(y)) - Number(isStreamLive(x)) || lastUsed(y) - lastUsed(x))
    .slice(0, RECENT_MAX);
  if (!pick.length) return null;
  const live = pick.filter(isStreamLive).length;
  return (
    <section aria-label="Recently used streams" className="card min-w-0 p-3">
      <h2 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
        {mine.length ? "Your recent streams" : "Recently used streams"}
        <span className="text-xs font-normal text-muted">last 24 h · {live} of {pick.length} live</span>
      </h2>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {pick.map((s) => (
          <li key={s.id} className="min-w-0">
            <button type="button" onClick={() => onOpen(s)} title={`${s.name}: open its page`}
              className="flex w-full min-w-0 flex-col items-start gap-0.5 rounded-lg border border-line px-2.5 py-1.5 text-left hover:bg-surface-2">
              <span className="flex w-full min-w-0 items-center gap-1.5">
                <span className="truncate font-mono text-sm font-semibold">{s.name}</span>
                <StatusBadge status={s.status} title={s.status_detail} />
              </span>
              <span className="w-full truncate text-xs text-muted">
                {upText(s, now)}{s.playback_mode === "once" ? " · plays once" : " · loop"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function GettingStarted({ canWrite, hasVideos, onLibrary, onCreate }: {
  canWrite: boolean; hasVideos: boolean; onLibrary: () => void; onCreate: () => void;
}) {
  const steps = [
    { title: "Add a video", text: "Upload it in the Video library, or copy it into the server's video folder and press Refresh.", done: hasVideos, icon: <FilmIcon /> },
    { title: "Create a stream", text: "Pick the video, a unique name and a start time; loop or play once.", done: false, icon: <PlusIcon /> },
    { title: "Add the camera", text: "Copy the rtsp:// URL into the Video Analytics portal as the camera URL.", done: false, icon: <CameraIcon /> },
  ];
  return (
    <div className="card overflow-hidden">
      <div className="bg-gradient-to-br from-blue-600 to-indigo-700 px-6 py-6 text-white">
        <h2 className="text-lg font-semibold">Publish a recorded video as a live camera</h2>
        <p className="mt-1 text-sm text-blue-100">No streams yet. Three steps, under a minute.</p>
      </div>
      <ol className="grid gap-3 p-6 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className={`rounded-xl border p-4 ${s.done ? "border-emerald-500/30 bg-emerald-500/5" : "border-line"}`}>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs ${s.done ? "bg-emerald-600 text-white" : "bg-brand-soft text-brand"}`}>
                {s.done ? "✓" : i + 1}
              </span>
              {s.title}
            </div>
            <p className="mt-2 text-sm text-muted">{s.text}</p>
          </li>
        ))}
      </ol>
      <div className="flex gap-2 px-6 pb-6">
        {canWrite && hasVideos && <button className="btn-primary" onClick={onCreate}><PlusIcon /> New stream</button>}
        <button className="btn-secondary" onClick={onLibrary}>Open video library</button>
      </div>
    </div>
  );
}
