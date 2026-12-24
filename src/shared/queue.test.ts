import { describe, expect, it } from "vitest";
import { commandLine, fullArgs, summarize, type JobState } from "./queue";

const job = (over: Partial<JobState>): JobState => ({
  id: "j",
  fileId: "f",
  recipeId: "compress-hevc",
  batch: 1,
  inputPath: "C:\\in.mkv",
  outputPath: "C:\\out.mp4",
  status: "waiting",
  percent: 0,
  doneSec: 0,
  durationSec: 100,
  speed: null,
  inputSize: 1000,
  outputSize: null,
  message: null,
  errorTail: null,
  command: "",
  warnings: [],
  ...over,
});

describe("batch summary", () => {
  it("does not count already-converted (skipped) files as progress", () => {
    const s = summarize({
      running: true,
      paused: false,
      pauseRequested: false,
      jobs: [
        job({ status: "skipped", percent: 100 }),
        job({ status: "skipped", percent: 100 }),
        job({ status: "running", percent: 30, doneSec: 30, speed: 2 }),
      ],
    });
    expect(s.total).toBe(1);
    expect(s.skipped).toBe(2);
    expect(s.fraction).toBeCloseTo(0.3);
    expect(s.remainingSec).toBe(35); // 70 s of video left at 2x
  });

  it("weights by duration and totals savings of finished files", () => {
    const s = summarize({
      running: false,
      paused: false,
      pauseRequested: false,
      jobs: [
        job({ status: "done", durationSec: 300, inputSize: 1000, outputSize: 250 }),
        job({ status: "waiting", durationSec: 100 }),
      ],
    });
    expect(s.fraction).toBeCloseTo(0.75);
    expect(s.savedBytes).toBe(750);
    expect(s.projectedOutBytes).toBe(500); // 250 done + 25% of the waiting 1000
  });
});

describe("batches", () => {
  it("progress covers only the latest press of Start", () => {
    const s = summarize({
      running: true,
      paused: false,
      pauseRequested: false,
      jobs: [job({ batch: 1, status: "cancelled" }), job({ batch: 2, status: "running", percent: 20 })],
    });
    expect(s.total).toBe(1);
    expect(s.cancelled).toBe(0);
    expect(s.fraction).toBeCloseTo(0.2);
  });
});

describe("command line", () => {
  it("adds the engine's safety and progress flags around the recipe arguments", () => {
    expect(fullArgs(["-i", "a.mkv"], "b.partial.mp4")).toEqual([
      "-hide_banner", "-n", "-progress", "pipe:1", "-nostats", "-i", "a.mkv", "b.partial.mp4",
    ]);
  });

  it("quotes arguments with spaces and symbols for display", () => {
    expect(commandLine("ffmpeg", ["-i", "C:\\My Videos\\Café & Co!.mkv", "-crf", "34"])).toBe(
      'ffmpeg -i "C:\\My Videos\\Café & Co!.mkv" -crf 34',
    );
  });
});

describe("docs/26 D: a file skipped for another reason is not \"already done\"", () => {
  it("counts only files whose output existed as already done", () => {
    const s = summarize({
      running: false,
      paused: false,
      pauseRequested: false,
      jobs: [
        job({ status: "skipped", percent: 100, alreadyDone: true, message: "Already done: the output file exists." }),
        job({ status: "skipped", percent: 100, message: "This file has no sound, so there is nothing to remove." }),
        job({ status: "done", percent: 100 }),
      ],
    });
    expect(s.skipped).toBe(2);
    expect(s.alreadyDone).toBe(1);
    expect(s.total).toBe(1);
  });
});

describe("one tool's own batch (docs/27 #1)", () => {
  it("Shrink's finished line ignores a later Convert images batch", () => {
    const state = {
      running: false,
      paused: false,
      pauseRequested: false,
      jobs: [
        job({ id: "a", recipeId: "compress-hevc", batch: 1, status: "done", outputSize: 100 }),
        job({ id: "b", recipeId: "convert-images", batch: 2, status: "done", outputSize: 5 }),
        job({ id: "c", recipeId: "convert-images", batch: 2, status: "done", outputSize: 5 }),
        job({ id: "d", recipeId: "convert-images", batch: 2, status: "failed" }),
      ],
    };
    const shrink = summarize(state, (j) => j.recipeId === "compress-hevc");
    expect(shrink.done).toBe(1);
    expect(shrink.failed).toBe(0);
    const images = summarize(state, (j) => j.recipeId === "convert-images");
    expect(images.done).toBe(2);
    expect(images.failed).toBe(1);
    // A tool with no jobs has no history: its bar shows the normal "N files" line.
    const none = summarize(state, (j) => j.recipeId === "audio-extract");
    expect(none.total + none.skipped).toBe(0);
    // Without a filter: the whole latest batch, as before.
    expect(summarize(state).done).toBe(2);
  });

  it("a mixed batch counts only the tool's own files", () => {
    const s = summarize(
      { running: false, paused: false, pauseRequested: false, jobs: [job({ id: "a", batch: 3, status: "done" }), job({ id: "b", recipeId: "x", batch: 3, status: "done" })] },
      (j) => j.recipeId === "compress-hevc",
    );
    expect(s.done).toBe(1);
  });
});
