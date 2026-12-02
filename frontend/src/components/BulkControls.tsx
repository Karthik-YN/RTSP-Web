import { useState, type ReactNode } from "react";
import { useRig } from "../hooks/useRigData";
import { api, ApiError } from "../services/api";
import type { BulkResult, Stream } from "../types/api";
import { ConfirmDialog, Spinner, useToast } from "./common";
import { PlayIcon, RestartIcon, StopIcon } from "./icons";

export type BulkAction = "start" | "stop" | "restart";

const LIVE = new Set(["RUNNING", "STARTING", "RESTARTING", "LEAD_IN", "WAITING_FOR_VIEWER"]);
export const isStreamLive = (s: Stream) => LIVE.has(s.status);

/**
 * Run start/stop/restart on many streams at once (POST /api/streams/bulk), with a confirm step
 * whenever the action would cut off someone reading a stream, and one toast for the result.
 */
export function useBulkRun(onDone?: () => void) {
  const rig = useRig();
  const toast = useToast();
  const [working, setWorking] = useState<BulkAction | null>(null);
  const [pending, setPending] = useState<{ action: BulkAction; streams: Stream[]; label: string; together: boolean } | null>(null);

  const exec = async (action: BulkAction, streams: Stream[], label: string, together = false) => {
    if (!streams.length) return;
    setWorking(action);
    try {
      const r: BulkResult = await api.bulk(streams.map((s) => s.id), action, together && action !== "stop");
      const failed = r.results.filter((x) => !x.ok);
      const verb = { start: "Started", stop: "Stopped", restart: "Restarted" }[action];
      if (failed.length) toast("bad", `${label}: ${r.ok} ok, ${failed.length} failed (${failed[0].error})`);
      else toast("ok", `${label}: ${verb.toLowerCase()} ${r.ok} stream${r.ok === 1 ? "" : "s"}.`);
    } catch (e) {
      toast("bad", (e as ApiError).message);
    } finally {
      setWorking(null);
      rig.refreshStreams();
      onDone?.();
    }
  };

  /** Ask first when readers would drop (stop/restart of more than one stream, or any with viewers). */
  const run = (action: BulkAction, streams: Stream[], label: string, together = false) => {
    const viewers = streams.reduce((n, s) => n + (s.runtime?.viewer_count ?? 0), 0);
    if (action !== "start" && (streams.length > 1 || viewers > 0)) setPending({ action, streams, label, together });
    else exec(action, streams, label, together);
  };

  const cap = rig.system?.streams;
  const dialog = pending && (() => {
    const viewers = pending.streams.reduce((n, s) => n + (s.runtime?.viewer_count ?? 0), 0);
    const n = pending.streams.length;
    const verb = pending.action === "stop" ? "Stop" : "Restart";
    return (
      <ConfirmDialog danger={pending.action === "stop"} title={`${verb} ${n} stream${n === 1 ? "" : "s"}?`}
        confirmLabel={`${verb} ${n}`}
        message={<>
          <p>{pending.label}.</p>
          {viewers > 0
            ? <p className="mt-2 font-medium text-amber-700 dark:text-amber-300">{viewers} reader{viewers === 1 ? " is" : "s are"} watching right now (an edge or a tester) and will lose the feed{pending.action === "restart" ? " for a few seconds" : ""}.</p>
            : <p className="mt-2">Nobody is reading these streams right now.</p>}
          {pending.action === "stop" && <p className="mt-2">The RTSP URLs stay the same; start them again any time.</p>}
          {pending.action === "restart" && pending.together && n > 1 && <p className="mt-2">They come back together, in the same instant, showing the same frame.</p>}
        </>}
        onCancel={() => setPending(null)}
        onConfirm={() => { const p = pending; setPending(null); exec(p.action, p.streams, p.label, p.together); }} />
    );
  })();

  /** Free start slots, so "Start all" can say up front how many will fit. */
  const freeSlots = cap ? Math.max(0, cap.max_active - cap.desired_running) : null;
  return { run, working, dialog, freeSlots };
}

/**
 * The fast buttons for a set of streams: "▶ Start 5" (the stopped ones) and "■ Stop 12" (the live ones).
 * A button with nothing to act on is not shown (no greyed-out "Start 0").
 * Used for "all shown" on the Streams page and for all streams of one video in the library.
 *
 * `allLabels` switches to the wording the Groups row uses: "Start all" / "Stop all", both always
 * present and disabled (with the reason in the tooltip) when there is nothing to act on, so the
 * buttons of a tile do not move around as its streams come up. Everything else is the same:
 * the same confirm step before readers are cut off, the same capacity warning.
 */
export function StreamSetControls({ streams, label, size = "xs", showRestart = false, allLabels = false, extra, of, onStart, together = false }: {
  streams: Stream[]; label: string; size?: "xs" | "sm"; showRestart?: boolean; allLabels?: boolean; extra?: ReactNode;
  /** what the set is (a video's name): buttons are then announced "Start all streams of <of>" */
  of?: string;
  /** Start all opens this (a settings form for the stopped streams) instead of starting them at once */
  onStart?: (stopped: Stream[]) => void;
  /** Restart all brings them back in the same instant (a video's streams; see "Start together") */
  together?: boolean;
}) {
  const { user } = useRig();
  const { run, working, dialog, freeSlots } = useBulkRun();
  if (!user.can_write || !streams.length) return null;
  const live = streams.filter(isStreamLive);
  const stopped = streams.filter((s) => !isStreamLive(s));
  const btn = size === "xs" ? "btn-secondary btn-xs" : "btn-secondary";
  const ic = "h-3.5 w-3.5";
  const tooMany = freeSlots !== null && stopped.length > freeSlots;
  const n = streams.length;
  // In `allLabels` mode a button with nothing to do stays, disabled, and says why.
  const startTitle = stopped.length === 0
    ? `Nothing to start: all ${n} stream(s) are already live`
    : tooMany ? `Only ${freeSlots} start slot(s) free (capacity); the rest will be refused`
    : onStart ? `Start the ${stopped.length} stopped stream(s): opens their settings first`
    : `Start the ${stopped.length} stopped stream(s) at once, each with its own settings (a video's Start all opens the settings form)`;
  const stopTitle = live.length === 0
    ? `Nothing to stop: none of the ${n} stream(s) are live`
    : `Stop the ${live.length} live stream(s)`;
  const restartTitle = live.length === 0
    ? `Nothing to restart: none of the ${n} stream(s) are live`
    : `Restart the ${live.length} live stream(s)${together && live.length > 1 ? " together (same instant, same frame)" : ""}`;
  return (
    <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {(allLabels || stopped.length > 0) && <button className={btn} disabled={!!working || stopped.length === 0}
        title={startTitle} aria-label={of ? `Start all streams of ${of}` : undefined}
        onClick={() => (onStart ? onStart(stopped) : run("start", stopped, `Start ${label}`))}>
        {working === "start" ? <Spinner /> : <PlayIcon className={`${ic} text-emerald-700`} />} {allLabels ? "Start all" : `Start ${stopped.length}`}
      </button>}
      {(allLabels || live.length > 0) && <button className={btn} disabled={!!working || live.length === 0} title={stopTitle}
        aria-label={of ? `Stop all streams of ${of}` : undefined}
        onClick={() => run("stop", live, `Stop ${label}`)}>
        {working === "stop" ? <Spinner /> : <StopIcon className={`${ic} text-red-600`} />} {allLabels ? "Stop all" : `Stop ${live.length}`}
      </button>}
      {showRestart && (allLabels || live.length > 0) && (
        <button className={btn} disabled={!!working || live.length === 0} title={restartTitle}
          aria-label={of ? `Restart all streams of ${of}` : undefined}
          onClick={() => run("restart", live, `Restart ${label}`, together)}>
          {working === "restart" ? <Spinner /> : <RestartIcon className={ic} />} {allLabels ? "Restart all" : "Restart"}
        </button>
      )}
      {extra}
      {dialog}
    </div>
  );
}
