import { describe, expect, it } from "vitest";
import { batchResult, batchText } from "./batch";

describe("round 2 review #12: the finished message", () => {
  it("waits while any job is waiting, running or not reported yet", () => {
    expect(batchResult([{ status: "done" }, { status: "running" }])).toBeNull();
    expect(batchResult([{ status: "done" }, { status: "waiting" }])).toBeNull();
    expect(batchResult([{ status: "done" }, "unseen"])).toBeNull();
  });
  it("counts what was cut, what failed and what was cancelled or cleared", () => {
    const r = batchResult([{ status: "done", outputPath: "D:\\out\\a.mp4" }, { status: "done", outputPath: "D:\\out\\b.mp4" }, { status: "failed" }, { status: "cancelled" }, "gone"]);
    expect(r).toEqual({ done: 2, failed: 1, cancelled: 2, last: "D:\\out\\b.mp4" });
    expect(batchText(r!, false)).toBe("2 clips cut. 1 failed, 2 canceled (see the queue).");
  });
  it("wording: one clip, many, montage; nothing cut means no message", () => {
    expect(batchText({ done: 1, failed: 0, cancelled: 0, last: null }, false)).toBe("1 clip cut.");
    expect(batchText({ done: 12, failed: 0, cancelled: 0, last: null }, false)).toBe("12 clips cut.");
    expect(batchText({ done: 27, failed: 0, cancelled: 0, last: null }, true)).toBe("27 montage clips cut.");
    expect(batchText({ done: 0, failed: 3, cancelled: 1, last: null }, false)).toBeNull();
  });
});
