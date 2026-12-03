/**
 * Converted copies and their original video.
 *
 * The converter names a copy after its source: "x (h264).mp4", "x (720p).mp4", "x (720p 16x9).mp4" (older
 * copies: "x (camera).mp4", "x (720p camera).mp4"), or for convention names a tag: ALPR_gate5_01_h264.mp4,
 * ALPR_tirupati_01_720p.mp4, ABANDON_bag_01_720p_16x9.mp4 (backend services/converter.py, target_rel).
 *
 * A copy is the same video for people: it belongs to the original's analytics (it inherits its tags) and its
 * streams are listed in the original's tile on the Streams page. Before, a copy started with no tags, so its
 * streams showed under "Not in any analytics" and the same video had two or three tiles.
 */
import type { Video, VideoAnalyticsLink } from "../types/api";

const SUFFIXES = [" (720p 16x9)", " (720p camera)", " (720p)", " (h264)", " (camera)"];
const COPY_TAGS = [["720p", "16x9"], ["720p"], ["h264"]];
const DROP = new Set(["h264", "720p", "1080p", "4k", "16x9"]);

const dirOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/") + 1) : "");
const stemOf = (name: string) => name.replace(/\.[^.]+$/, "");
const fileOf = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);

/** copy id -> the id of the video it was made from (one step; see rootOf for chains). */
export function copyParents(videos: Video[]): Map<number, number> {
  const byStem = new Map<string, Video>();
  const byConv = new Map<string, Video[]>();
  for (const v of videos) {
    const d = dirOf(v.rel_path);
    const k = (d + stemOf(fileOf(v.rel_path))).toLowerCase();
    if (!byStem.has(k)) byStem.set(k, v);
    const p = v.name_parts;
    if (p) {
      const ck = `${d}|${p.what}|${p.where}|${p.nn}`.toLowerCase();
      byConv.set(ck, [...(byConv.get(ck) ?? []), v]);
    }
  }
  const parent = new Map<number, number>();
  for (const v of videos) {
    const d = dirOf(v.rel_path);
    const stem = stemOf(fileOf(v.rel_path));
    const p = v.name_parts;
    if (p && p.tags.length) {
      for (const ct of COPY_TAGS) {
        if (p.tags.length < ct.length || ct.some((t, i) => p.tags[p.tags.length - ct.length + i].toLowerCase() !== t)) continue;
        const base = p.tags.slice(0, p.tags.length - ct.length).map((t) => t.toLowerCase()).join("_");
        const found = (byConv.get(`${d}|${p.what}|${p.where}|${p.nn}`.toLowerCase()) ?? [])
          .filter((o) => o.id !== v.id && o.name_parts!.tags.filter((t) => !DROP.has(t.toLowerCase())).map((t) => t.toLowerCase()).join("_") === base)
          .sort((x, y) => x.name_parts!.tags.length - y.name_parts!.tags.length || x.id - y.id)[0];
        if (found) { parent.set(v.id, found.id); break; }
      }
      if (parent.has(v.id)) continue;
    }
    for (const sfx of SUFFIXES) {
      if (!stem.endsWith(sfx)) continue;
      const o = byStem.get((d + stem.slice(0, -sfx.length)).toLowerCase());
      if (o && o.id !== v.id) { parent.set(v.id, o.id); break; }
    }
  }
  return parent;
}

/** copy id -> the original at the start of the chain (a 720p copy of an h264 copy -> the first file). */
export function copyRoots(videos: Video[]): Map<number, number> {
  const parent = copyParents(videos);
  const root = new Map<number, number>();
  for (const id of parent.keys()) {
    let r = id;
    const seen = new Set<number>();
    while (parent.has(r) && !seen.has(r)) { seen.add(r); r = parent.get(r)!; }
    if (r !== id) root.set(id, r);
  }
  return root;
}

/**
 * Each video with `copy_of` (its original's id, for a copy) and, on a copy, the original's analytics too, marked
 * `via` (the original's id) and with no card of their own (slot_id null). A copy's own tags stay as they are.
 */
export function withCopies(videos: Video[]): Video[] {
  const roots = copyRoots(videos);
  if (!roots.size) return videos;
  const byId = new Map(videos.map((v) => [v.id, v]));
  return videos.map((v) => {
    const r = roots.get(v.id);
    const orig = r != null ? byId.get(r) : undefined;
    if (!orig) return v;
    const own = v.analytics ?? [];
    const have = new Set(own.map((a) => a.id));
    const inherited: VideoAnalyticsLink[] = (orig.analytics ?? []).filter((a) => !a.via && !have.has(a.id))
      .filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i)
      .map((a) => ({ id: a.id, name: a.name, slot_id: null, via: orig.id, via_name: orig.filename }));
    return { ...v, copy_of: orig.id, analytics: [...own, ...inherited] };
  });
}

/** What kind of copy a file is, for a short label ("720p copy"); null for an original. */
export function copyLabel(v: Video | null | undefined): string | null {
  if (!v || v.copy_of == null) return null;
  const n = v.filename.toLowerCase();
  if (n.includes("16x9")) return "16:9 copy";
  if (n.includes("720p")) return "720p copy";
  if (n.includes("h264")) return "H.264 copy";
  if (n.includes("camera")) return "camera copy";
  return "copy";
}
