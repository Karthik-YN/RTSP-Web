import { describe, expect, it } from "vitest";
import type { Video } from "../types/api";
import { copyLabel, copyRoots, withCopies } from "./copies";

let next = 1;
function v(rel: string, extra: Partial<Video> = {}): Video {
  const file = rel.split("/").pop()!;
  const m = /^([A-Z][A-Z0-9]{1,7})_([a-z0-9-]+)_(\d{2})((?:_[a-z0-9]+)*)\.\w+$/i.exec(file);
  const name_parts = m ? { what: m[1], where: m[2], nn: Number(m[3]), tags: m[4] ? m[4].slice(1).split("_") : [] } : null;
  return { id: next++, rel_path: rel, filename: file, analytics: [], name_parts, ...extra } as unknown as Video;
}

describe("converted copies", () => {
  it("finds the original of every kind of copy name (as the converter makes them, old and new)", () => {
    const orig = v("ALPR_tirupati_01.mp4");
    const c720 = v("ALPR_tirupati_01_720p.mp4");
    const h264 = v("ALPR_tirupati_01_h264.mp4");
    const bag = v("ABANDON_bag_01.mp4");
    const bag169 = v("ABANDON_bag_01_720p_16x9.mp4");
    const red = v("Redlight.mp4");
    const redCam = v("Redlight (camera).mp4");
    const redH = v("Redlight (h264).mp4");
    const fall = v("fall_on_camera_extended.mp4");
    const fall720cam = v("fall_on_camera_extended (720p camera).mp4");
    const avi = v("FALL_office_01.avi");
    const aviH = v("FALL_office_01_h264.mp4");
    const lonely = v("Traffic_ANPR (720p).mp4"); // its original is not in the library
    const other = v("ALPR_tirupati_02.mp4"); // another video, not a copy
    const sub = v("site/PPE_gate_01_720p.mp4"); // a copy in another folder than PPE_gate_01
    const subOrig = v("PPE_gate_01.mp4");
    const all = [orig, c720, h264, bag, bag169, red, redCam, redH, fall, fall720cam, avi, aviH, lonely, other, sub, subOrig];
    const roots = copyRoots(all);
    expect(roots.get(c720.id)).toBe(orig.id);
    expect(roots.get(h264.id)).toBe(orig.id);
    expect(roots.get(bag169.id)).toBe(bag.id);
    expect(roots.get(redCam.id)).toBe(red.id);
    expect(roots.get(redH.id)).toBe(red.id);
    expect(roots.get(fall720cam.id)).toBe(fall.id);
    expect(roots.get(aviH.id)).toBe(avi.id);
    for (const x of [orig, bag, red, fall, avi, lonely, other, sub, subOrig]) expect(roots.has(x.id)).toBe(false);
  });

  it("a copy inherits its original's analytics, marked as inherited; its own stay", () => {
    const orig = v("ALPR_gate5_01.mp4", { analytics: [{ id: 4, name: "VehicleALPR", slot_id: 22 }] });
    const copy = v("ALPR_gate5_01_h264.mp4", { analytics: [{ id: 9, name: "Parking", slot_id: 30 }] });
    const [o, c] = withCopies([orig, copy]);
    expect(o).toBe(orig);
    expect(c.copy_of).toBe(orig.id);
    expect(c.analytics).toEqual([
      { id: 9, name: "Parking", slot_id: 30 },
      { id: 4, name: "VehicleALPR", slot_id: null, via: orig.id, via_name: "ALPR_gate5_01.mp4" },
    ]);
    expect(copyLabel(c)).toBe("H.264 copy");
    expect(copyLabel(o)).toBeNull();
  });

  it("does not repeat an analytics the copy is already in itself", () => {
    const orig = v("ANPR_road_01.mp4", { analytics: [{ id: 2, name: "videoANPR", slot_id: 1 }] });
    const copy = v("ANPR_road_01_720p.mp4", { analytics: [{ id: 2, name: "videoANPR", slot_id: 7 }] });
    expect(withCopies([orig, copy])[1].analytics).toEqual([{ id: 2, name: "videoANPR", slot_id: 7 }]);
  });
});
