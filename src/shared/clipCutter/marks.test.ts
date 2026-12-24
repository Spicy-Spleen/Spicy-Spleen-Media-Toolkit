import { describe, expect, it } from "vitest";
import { actionOutside, clampMarks, dragWithPush, MIN_KEEP_SEC, proposeAround, setIn, setOut, type Marks, type MarkName, type Pushed } from "./marks";

/** Plays a drag: the mouse goes through `path` (seconds); returns the marks after each step. */
function drag(start: Marks, which: MarkName, path: number[], dur = 60): Marks[] {
  let pushed: Pushed = null;
  return path.map((t) => {
    const r = dragWithPush(start, which, t, pushed, dur);
    pushed = r.pushed;
    return r.marks;
  });
}

describe("dragging a mark: push and stay (owner 2026-12-04)", () => {
  const m: Marks = { in: 10, action: 20, out: 30 };

  it("IN moves alone while it stays before ACTION and OUT", () => {
    expect(drag(m, "in", [12, 5])).toEqual([
      { in: 12, action: 20, out: 30 },
      { in: 5, action: 20, out: 30 },
    ]);
  });

  it("IN dragged past OUT pushes OUT (and ACTION) ahead; dragged back, both stay where they were pushed", () => {
    const steps = drag(m, "in", [29.9, 35, 40, 25, 12]);
    expect(steps[0]).toEqual({ in: 29.9, action: 29.9, out: 30.1 });
    expect(steps[1]).toEqual({ in: 35, action: 35, out: 35 + MIN_KEEP_SEC });
    expect(steps[2]).toEqual({ in: 40, action: 40, out: 40.2 });
    expect(steps[3]).toEqual({ in: 25, action: 40, out: 40.2 });
    expect(steps[4]).toEqual({ in: 12, action: 40, out: 40.2 });
  });

  it("OUT dragged past IN pushes IN (and ACTION); dragged back, they stay", () => {
    const steps = drag(m, "out", [10.1, 4, 50]);
    expect(steps[0]).toEqual({ in: 9.9, action: 10.1, out: 10.1 });
    expect(steps[1]).toEqual({ in: 3.8, action: 4, out: 4 });
    expect(steps[2]).toEqual({ in: 3.8, action: 4, out: 50 });
  });

  it("stacked (IN = OUT): grab the top mark (OUT), drag left: it pushes IN left; drag right: IN stays", () => {
    const stacked: Marks = { in: 5, action: null, out: 5 };
    const steps = drag(stacked, "out", [4, 2, 8]);
    expect(steps[0]).toEqual({ in: 3.8, action: null, out: 4 });
    expect(steps[1]).toEqual({ in: 1.8, action: null, out: 2 });
    expect(steps[2]).toEqual({ in: 1.8, action: null, out: 8 });
    // As close as the app allows (MIN_KEEP_SEC apart): the same.
    expect(drag({ in: 5, action: null, out: 5.2 }, "out", [3]).at(-1)).toEqual({ in: 2.8, action: null, out: 3 });
  });

  it("stays inside the clip at both ends", () => {
    expect(drag(m, "in", [-5, 70]).at(-1)).toEqual({ in: 59.8, action: 59.8, out: 60 });
    expect(drag(m, "in", [-5])[0]).toEqual({ in: 0, action: 20, out: 30 });
    expect(drag(m, "out", [-5]).at(-1)).toEqual({ in: 0, action: 0.2, out: 0.2 });
    expect(drag(m, "out", [99]).at(-1)).toEqual({ in: 10, action: 20, out: 60 });
  });
});

describe("ACTION always stays between IN and OUT (docs/20 item 16)", () => {
  const m: Marks = { in: 10, action: 20, out: 30 };

  it("dragging ACTION stops at IN and at OUT", () => {
    expect(drag(m, "action", [35, 2, 25])).toEqual([
      { in: 10, action: 30, out: 30 },
      { in: 10, action: 10, out: 30 },
      { in: 10, action: 25, out: 30 },
    ]);
  });

  it("IN dragged past ACTION pushes it along and it stays there; OUT the same from the other side", () => {
    expect(drag(m, "in", [22, 24, 15])).toEqual([
      { in: 22, action: 22, out: 30 },
      { in: 24, action: 24, out: 30 },
      { in: 15, action: 24, out: 30 },
    ]);
    expect(drag(m, "out", [18, 16, 28])).toEqual([
      { in: 10, action: 18, out: 18 },
      { in: 10, action: 16, out: 16 },
      { in: 10, action: 16, out: 28 },
    ]);
  });

  it("I / O at the playhead and Around keep ACTION inside", () => {
    expect(setIn(m, 25, 60)).toEqual({ in: 25, action: 25, out: 30 });
    expect(setOut(m, 15, 60)).toEqual({ in: 10, action: 15, out: 15 });
    expect(proposeAround(m, 60, 8, 4)).toEqual({ in: 12, action: 20, out: 24 });
    expect(proposeAround({ in: 0, action: 1, out: 60 }, 60, 8, 0)).toEqual({ in: 0, action: 1, out: 1 });
    expect(proposeAround(m, 60, 0, 0)).toEqual({ in: 20, action: 20, out: 20.2 });
  });

  it("an old saved ACTION outside IN–OUT goes to the nearest edge", () => {
    const old = { in: 10, action: 35.5, out: 30 };
    expect(actionOutside(old)).toBe(true);
    expect(clampMarks(old, 60)).toEqual({ in: 10, action: 30, out: 30 });
    expect(clampMarks({ in: 10, action: 3, out: 30 }, 60).action).toBe(10);
    expect(actionOutside(clampMarks(old, 60))).toBe(false);
    expect(actionOutside({ in: 10, action: null, out: 30 })).toBe(false);
  });
});
