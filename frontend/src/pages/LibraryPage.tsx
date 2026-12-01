import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useRig } from "../hooks/useRigData";
import { VideoLibrary } from "../components/VideoLibrary";
import { AssignDialog, SuggestionsDialog } from "../components/LibraryAnalytics";
import { useToast } from "../components/common";
import { TagIcon } from "../components/icons";
import { api } from "../services/api";
import { isNewUntagged } from "../lib/libraryFilters";
import type { AnalyticsSuggestion, Video } from "../types/api";

/** How often the library is re-read while this page is open, so new videos and their snapshots show up quickly. */
const LIBRARY_REFRESH_MS = 5000;

/**
 * Library: every video with its snapshot (hover a snapshot for its details). Upload, tag to analytics,
 * play, rename, convert. Streams are created and controlled on the Streams page only.
 */
export function LibraryPage() {
  const rig = useRig();
  const toast = useToast();
  const all = rig.videos;
  const canWrite = !!rig.user?.can_write;
  const [, setParams] = useSearchParams();
  useEffect(() => { document.title = "Library · RTSP Studio"; }, []);

  // re-read the library every few seconds while the page is open (the app-wide poll is slower)
  const { refreshVideos } = rig;
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) refreshVideos(); }, LIBRARY_REFRESH_MS);
    return () => clearInterval(t);
  }, [refreshVideos]);

  // a video that appears while the page is open: say so, and offer to tag it straight away
  const known = useRef<Set<number> | null>(null);
  const [tagging, setTagging] = useState<Video[] | null>(null);
  useEffect(() => {
    if (!all) return;
    if (known.current === null) { known.current = new Set(all.map((v) => v.id)); return; }
    const arrived = all.filter((v) => !known.current!.has(v.id));
    for (const v of arrived) known.current.add(v.id);
    const fresh = arrived.filter((v) => isNewUntagged(v));
    if (!fresh.length) return;
    const what = fresh.length === 1 ? fresh[0].filename : `${fresh.length} new videos`;
    toast("info", `${what} added to the library. Add ${fresh.length === 1 ? "it" : "them"} to an analytics.`,
      canWrite ? { label: "Tag now", run: () => setTagging(fresh) } : undefined);
  }, [all, canWrite, toast]);

  const untagged = useMemo(() => (all ?? []).filter((v) => isNewUntagged(v)), [all]);

  // name-based suggestions, re-checked whenever videos or their analytics change
  const [suggestions, setSuggestions] = useState<AnalyticsSuggestion[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const sig = (all ?? []).map((v) => `${v.id}:${v.analytics?.length ?? 0}`).join(",");
  useEffect(() => {
    if (!canWrite) return;
    let live = true;
    api.analyticsSuggestions().then((s) => live && setSuggestions(s)).catch(() => {});
    return () => { live = false; };
  }, [sig, canWrite]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-2xl font-bold tracking-tight">Library</h1>
          <p className="text-sm text-muted">Every video on this server, with its snapshot. Hover a snapshot for its details,
            click it to play. Tags show which analytics a video belongs to.</p>
        </div>
        {canWrite && suggestions.length > 0 && (
          <button className="btn-secondary" onClick={() => setReviewing(true)}
            title="Videos whose names match an analytics they are not in yet">
            <TagIcon /> Suggested analytics ({suggestions.length})
          </button>
        )}
      </div>

      {untagged.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm"
          role="status" data-testid="new-videos-banner">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white"><TagIcon /></span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              {untagged.length === 1 ? "1 new video is" : `${untagged.length} new videos are`} not in any analytics yet
            </div>
            <div className="truncate text-xs text-amber-800 dark:text-amber-300" title={untagged.map((v) => v.filename).join("\n")}>
              {untagged.slice(0, 4).map((v) => v.filename).join(", ")}{untagged.length > 4 ? ` and ${untagged.length - 4} more` : ""}
            </div>
          </div>
          <button className="btn-secondary btn-xs" onClick={() => setParams({ analytics: "none" }, { replace: true })}>Show them</button>
          {canWrite && rig.analytics && (
            <button className="btn-primary btn-xs" onClick={() => setTagging(untagged)}>
              <TagIcon className="h-3.5 w-3.5" /> Tag {untagged.length === 1 ? "it" : `all ${untagged.length}`}
            </button>
          )}
        </div>
      )}

      <VideoLibrary videos={all ?? []} loading={rig.videosLoading} user={rig.user} onChanged={rig.refreshVideos} />

      {tagging && rig.analytics && (
        <AssignDialog videos={tagging} tree={rig.analytics} onClose={() => setTagging(null)}
          onDone={(added, n) => {
            setTagging(null);
            toast("ok", n ? `${n} link${n === 1 ? "" : "s"} added: ${added.join(", ")}.` : "Already in those analytics.");
            rig.refreshVideos();
            rig.refreshAnalytics();
          }} />
      )}
      {reviewing && (
        <SuggestionsDialog items={suggestions} onClose={() => setReviewing(false)}
          onDone={(n) => {
            setReviewing(false);
            toast("ok", `${n} video${n === 1 ? "" : "s"} added to analytics.`);
            rig.refreshVideos();
            rig.refreshAnalytics();
          }} />
      )}
    </div>
  );
}
