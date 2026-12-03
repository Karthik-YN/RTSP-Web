// Library <-> analytics: add videos to analytics, review name-based suggestions, filter by analytics.
import { useMemo, useState } from "react";
import { api, ApiError } from "../services/api";
import type { AnalyticsCategory, AnalyticsSuggestion, Video } from "../types/api";
import { ErrorBox, Modal, Spinner, useToast } from "./common";
import { useRig, useRigPick } from "../hooks/useRigData";
import { TagIcon } from "./icons";

import type { AnalyticsFilter } from "../lib/libraryFilters";
export type { AnalyticsFilter };

export function filterByAnalytics(videos: Video[], f: AnalyticsFilter): Video[] {
  if (!f) return videos;
  if (f === "none") return videos.filter((v) => !v.analytics?.length);
  const id = Number(f);
  return videos.filter((v) => v.analytics?.some((a) => a.id === id));
}

export function AnalyticsFilterSelect({ value, onChange, tree }: {
  value: AnalyticsFilter; onChange: (f: AnalyticsFilter) => void; tree: AnalyticsCategory[] | null;
}) {
  return (
    <select className="input w-auto max-w-[14rem] max-sm:max-w-none max-sm:flex-1" value={value} aria-label="Filter by analytics"
      onChange={(e) => onChange(e.target.value as AnalyticsFilter)}>
      <option value="">All analytics</option>
      <option value="none">Not in any analytics</option>
      {(tree ?? []).map((c) => (
        <optgroup key={c.id} label={c.name}>
          {c.analytics.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/**
 * Add videos to analytics, or take them out: tick to add, untick an analytics they are in to remove it (its video
 * card goes; the video stays in the library). A card that still has streams is not removed (delete or move its
 * streams first), and a tag a converted copy inherits from its original is changed on the original.
 */
export function AssignDialog({ videos, tree, onClose, onDone }: {
  videos: Video[]; tree: AnalyticsCategory[]; onClose: () => void;
  /** names of the analytics that got new links, how many links were added, and the analytics removed */
  onDone: (added: string[], links: number, removed?: string[]) => void;
}) {
  const { streams: rigStreams } = useRig();
  const streams = Array.isArray(rigStreams) ? rigStreams : [];
  const info = useMemo(() => {
    const own = new Map<number, number>();
    const via = new Map<number, string>();
    const cards = new Map<number, number[]>(); // analytics -> card ids of these videos
    for (const v of videos) {
      for (const a of (v.analytics ?? []).filter((x, i, xs) => xs.findIndex((y) => y.id === x.id && !!y.via === !!x.via) === i)) {
        if (a.via) { via.set(a.id, a.via_name ?? "its original"); continue; }
        own.set(a.id, (own.get(a.id) ?? 0) + 1);
        if (a.slot_id != null) cards.set(a.id, [...(cards.get(a.id) ?? []), a.slot_id]);
      }
    }
    const busy = new Map<number, number>(); // analytics -> streams made from these cards
    for (const [aid, ids] of cards) {
      const set = new Set(ids);
      const n = streams.filter((x) => x.slot_id != null && set.has(x.slot_id)).length;
      if (n) busy.set(aid, n);
    }
    return {
      all: new Set([...own].filter(([, n]) => n === videos.length).map(([id]) => id)),
      some: new Set([...own].filter(([, n]) => n < videos.length).map(([id]) => id)),
      via, cards, busy,
    };
  }, [videos, streams]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [dropped, setDropped] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const flip = (set: Set<number>, id: number) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const names = useMemo(() => new Map(tree.flatMap((c) => c.analytics.map((a) => [a.id, a.name] as const))), [tree]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = picked.size ? await api.assignVideos(videos.map((v) => v.id), [...picked]) : { created: [] };
      for (const aid of dropped) for (const sid of info.cards.get(aid) ?? []) await api.deleteSlot(sid);
      onDone([...new Set(r.created.map((c) => c.analytics_name))], r.created.length, [...dropped].map((id) => names.get(id) ?? `#${id}`));
    } catch (e) {
      setErr((e as ApiError).message);
      setBusy(false);
    }
  };
  const one = videos.length === 1;
  const changes = picked.size + dropped.size;
  const label = [picked.size ? `Add to ${picked.size}` : null, dropped.size ? `remove from ${dropped.size}` : null].filter(Boolean).join(", ");
  return (
    <Modal title={one ? `Add ${videos[0].filename} to analytics` : `Add ${videos.length} videos to analytics`} onClose={onClose}>
      <p className="mb-3 text-sm text-muted">
        Tick to add: each analytics gets a video card per video, ready to run from its page. Untick to take
        {one ? " it" : " them"} out of an analytics (the video stays in the library).
        {!one && " A video already in an analytics is not added twice."}
      </p>
      <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1" data-testid="assign-list">
        {tree.map((c) => (
          <fieldset key={c.id}>
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{c.name}</legend>
            <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
              {c.analytics.map((a) => {
                const all = info.all.has(a.id);
                const via = !all && !info.some.has(a.id) ? info.via.get(a.id) : undefined;
                const streamsHere = info.busy.get(a.id) ?? 0;
                const locked = !!via || (all && streamsHere > 0);
                const checked = all ? !dropped.has(a.id) : !!via || picked.has(a.id);
                const why = via ? `Inherited from ${via} (this is a converted copy of it): change it there`
                  : all && streamsHere ? `Its video card has ${streamsHere} stream(s): delete or move them first (Streams page)` : undefined;
                return (
                  <label key={a.id} title={why}
                    className={`flex items-center gap-2 rounded px-1 py-1.5 text-sm ${locked ? "text-muted" : "hover:bg-surface-2"}`}>
                    <input type="checkbox" className="h-4 w-4" checked={checked} disabled={locked}
                      onChange={() => (all ? setDropped((d) => flip(d, a.id)) : setPicked((p) => flip(p, a.id)))} />
                    <span className="truncate">{a.name}</span>
                    {all && !dropped.has(a.id) && <span className="text-xs">{streamsHere ? `(in, ${streamsHere} stream${streamsHere === 1 ? "" : "s"})` : "(in)"}</span>}
                    {all && dropped.has(a.id) && <span className="text-xs font-medium text-red-600 dark:text-red-400">(will be removed)</span>}
                    {via && <span className="truncate text-xs">(via original)</span>}
                    {info.some.has(a.id) && <span className="text-xs text-muted">(some already in)</span>}
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      {err && <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className={dropped.size && !picked.size ? "btn-danger" : "btn-primary"} disabled={!changes || busy} onClick={save}>
          {busy && <Spinner />} {changes ? label.charAt(0).toUpperCase() + label.slice(1) + " analytics" : "Add to analytics"}
        </button>
      </div>
    </Modal>
  );
}

/** Review suggestions (all ticked); only the ticked ones are linked, and only on a click. */
export function SuggestionsDialog({ items, onClose, onDone }: {
  items: AnalyticsSuggestion[]; onClose: () => void; onDone: (n: number) => void;
}) {
  const key = (s: AnalyticsSuggestion) => `${s.analytics_id}:${s.video_id}`;
  const [picked, setPicked] = useState<Set<string>>(() => new Set(items.map(key)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const byAnalytics = useMemo(() => {
    const m = new Map<string, AnalyticsSuggestion[]>();
    for (const s of items) m.set(s.analytics_name, [...(m.get(s.analytics_name) ?? []), s]);
    return [...m.entries()];
  }, [items]);
  const toggle = (k: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(k)) n.delete(k); else n.add(k);
    return n;
  });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      // one call per analytics: the API links every listed video to every listed analytics
      let n = 0;
      for (const [, list] of byAnalytics) {
        const chosen = list.filter((s) => picked.has(key(s)));
        if (chosen.length) n += (await api.assignVideos(chosen.map((s) => s.video_id), [chosen[0].analytics_id])).created.length;
      }
      onDone(n);
    } catch (e) {
      setErr((e as ApiError).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Suggested analytics" onClose={onClose}>
      <p className="mb-3 text-sm text-muted">Matched from words in the file names. Untick anything that doesn't belong.</p>
      <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1" data-testid="suggestions">
        {byAnalytics.map(([name, list]) => (
          <div key={name}>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{name}</div>
            {list.map((s) => (
              <label key={key(s)} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-surface-2">
                <input type="checkbox" checked={picked.has(key(s))} onChange={() => toggle(key(s))} />
                <span className="min-w-0 flex-1 truncate">{s.rel_path}</span>
                <span className="text-xs text-muted">"{s.word}"</span>
              </label>
            ))}
          </div>
        ))}
      </div>
      {err && <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Not now</button>
        <button className="btn-primary" disabled={!picked.size || busy} onClick={save}>
          {busy && <Spinner />} Add {picked.size} selected
        </button>
      </div>
    </Modal>
  );
}

/** A visible "Tag" button: link one or more library videos to analytics (opens the picker). Usable anywhere. */
export function TagButton({ videoIds, compact = false, className = "" }: {
  videoIds: number[]; compact?: boolean; className?: string;
}) {
  const rig = useRigPick(["videos", "analytics", "user"]);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const videos = (rig?.videos ?? []).filter((v) => videoIds.includes(v.id));
  if (!rig || !rig.user?.can_write || videos.length === 0) return null;
  const untagged = videos.every((v) => !v.analytics?.length);
  const label = untagged ? "Tag to analytics" : "Tag";
  return (
    <>
      <button type="button" data-testid="tag-button"
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${untagged
          ? "border border-dashed border-brand/60 text-brand hover:bg-brand-soft"
          : "bg-surface-2 text-muted ring-1 ring-inset ring-line hover:text-fg"} ${className}`}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        title="Link to analytics" aria-label={`Link ${videos.length === 1 ? videos[0].filename : `${videos.length} videos`} to analytics`}>
        <TagIcon className="h-3 w-3" />{compact && !untagged ? null : <span>{label}</span>}
      </button>
      {open && rig.analytics && (
        <AssignDialog videos={videos} tree={rig.analytics} onClose={() => setOpen(false)}
          onDone={(added, n, removed = []) => {
            setOpen(false);
            toast("ok", [n ? `Linked to ${added.join(", ")}.` : "", removed.length ? `Removed from ${removed.join(", ")}.` : ""].filter(Boolean).join(" ")
              || "Already in those analytics.");
            rig.refreshVideos();
            rig.refreshAnalytics();
          }} />
      )}
    </>
  );
}
