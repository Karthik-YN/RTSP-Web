/**
 * Which analytics a stream belongs to, the same everywhere (Streams page, Overview, analytics pages).
 *
 * A stream made from an analytics' video card is linked to that card (its slot). A stream made anywhere else
 * (New stream, a tile's Add streams, the Library) has no card, but its video may be tagged with analytics:
 * it belongs to those too. Before, such streams showed under "Not in any analytics" even when their video was
 * tagged (e.g. ALPR_kangeyam with VehicleALPR).
 */
import type { AnalyticsCategory, Stream, Video } from "../types/api";

export interface AnalyticsRef { id: number; name: string; code?: string | null }

export interface StreamAnalyticsIndex {
  /** the analytics a stream is listed under: its card's, else its video's first tag (in the Overview's order) */
  primary: (s: Stream) => AnalyticsRef | null;
  /** every analytics the stream belongs to: its card's, or all of its video's tags */
  all: (s: Stream) => AnalyticsRef[];
  /** true when the stream is linked through its video's tag, not made from the analytics' card */
  viaTag: (s: Stream) => boolean;
  /** the Overview's order of analytics (sections follow it) */
  order: Map<number, number>;
}

export function buildStreamAnalytics(analytics: AnalyticsCategory[] | null | undefined,
  videos: Video[] | null | undefined): StreamAnalyticsIndex {
  const byId = new Map<number, AnalyticsRef>();
  const order = new Map<number, number>();
  const slotOwner = new Map<number, AnalyticsRef>();
  for (const c of analytics ?? []) {
    for (const a of c.analytics) {
      const ref = { id: a.id, name: a.name, code: a.code };
      byId.set(a.id, ref);
      order.set(a.id, order.size);
      for (const sid of a.slot_ids) slotOwner.set(sid, ref);
    }
  }
  const tagsOfVideo = new Map<number, AnalyticsRef[]>();
  for (const v of videos ?? []) {
    const ids = [...new Set((v.analytics ?? []).map((t) => t.id))].filter((id) => byId.has(id))
      .sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0));
    if (ids.length) tagsOfVideo.set(v.id, ids.map((id) => byId.get(id)!));
  }
  const card = (s: Stream) => (s.slot_id != null ? slotOwner.get(s.slot_id) ?? null : null);
  const tags = (s: Stream) => (s.video_id != null ? tagsOfVideo.get(s.video_id) ?? [] : []);
  return {
    primary: (s) => card(s) ?? tags(s)[0] ?? null,
    all: (s) => { const c = card(s); return c ? [c] : tags(s); },
    viaTag: (s) => !card(s) && tags(s).length > 0,
    order,
  };
}
