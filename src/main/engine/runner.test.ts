import { describe, expect, it, vi } from "vitest";

// C2: when Windows refuses to start ffmpeg.exe the error can be thrown on the spot (not as an event).
vi.mock("node:child_process", () => ({
  spawn: () => {
    throw new Error("spawn ENAMETOOLONG");
  },
}));

import { runFfmpeg } from "./runner";

describe("runFfmpeg when ffmpeg can't be started", () => {
  it("answers with a start error instead of throwing, and Cancel is harmless", async () => {
    const h = runFfmpeg("ffmpeg.exe", ["-i", "x"], () => {});
    h.cancel();
    const r = await h.done;
    expect(r.spawnError).toContain("ENAMETOOLONG");
    expect(r.code).toBeNull();
  });
});
