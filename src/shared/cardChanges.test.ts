import { describe, expect, it } from "vitest";
import { batFfmpegArgs, IN, plusAppleTag } from "../../test/batArgs";
import { compressHevc } from "../recipes/compressHevc";
import { resolveOptions } from "../recipes/options";
import { automaticOptions, buildWithChanges, cardBaseArgs, cardCommandKey, changedRows, changesFromEdit, findOverrides, staticAutomatic } from "./cardChanges";
import { parseProbe, type ProbeInfo } from "./probe";

const opts = (chosen = {}) => resolveOptions(compressHevc, chosen);
const today = (chosen = {}, probe: ProbeInfo | null = null) => compressHevc.build({ path: IN }, opts(chosen), probe);

/** A stereo AAC file at 96 kb/s (below Shrink's 128k, so the source cap lowers it). */
const lowAudio = parseProbe({
  streams: [
    { codec_type: "video", codec_name: "h264", width: 1920, height: 1080 },
    { codec_type: "audio", codec_name: "aac", channels: 2, bit_rate: "96000", tags: { language: "eng" } },
  ],
});

describe("a Shrink card", () => {
  it("with no changes builds exactly today's command (old cards load as before)", () => {
    for (const changes of [undefined, []]) {
      const jobs = buildWithChanges(compressHevc, { path: IN }, opts(), null, changes);
      expect(jobs).toEqual(today());
      expect(jobs[0].args).toEqual(plusAppleTag(batFfmpegArgs("CPU_Cartoon.bat").args));
    }
    // Same on a scanned file (source caps, track choices, title tags).
    expect(buildWithChanges(compressHevc, { path: IN }, opts(), lowAudio)).toEqual(today({}, lowAudio));
  });

  it("with changes: the tool's command, then exactly those changes", () => {
    const base = today()[0].args;
    const job = buildWithChanges(compressHevc, { path: IN }, opts(), null, [
      { op: "set", option: "-crf", value: "30" },
      { op: "remove", option: "-tune" },
      { op: "add", option: "-g", value: "250" },
    ])[0];
    const expected = [...base];
    expected[expected.indexOf("-crf") + 1] = "30";
    expected.splice(expected.indexOf("-tune"), 2);
    expected.push("-g", "250");
    expect(job.args).toEqual(expected);
    expect(job.warnings ?? []).toEqual([]);
    // Output naming, progress and everything else the tool decided stay the same.
    expect({ ...job, args: [] }).toEqual({ ...today()[0], args: [] });
  });

  it("a change that no longer fits this file is applied as far as possible and shown on the row", () => {
    const job = buildWithChanges(compressHevc, { path: IN }, opts(), null, [{ op: "remove", option: "-vf" }])[0];
    expect(job.args).toEqual(today()[0].args);
    expect(job.warnings?.[0]).toBe("“Video filters” wasn't changed: this command no longer has a video filters setting.");
  });
});

describe("overrides", () => {
  it("finds what the tool chose automatically from the file", () => {
    const auto = automaticOptions(compressHevc, { path: IN }, opts(), lowAudio, [{ option: "-c:v", reason: "Picked by the hardware test." }]);
    expect(auto.map((a) => a.option)).toEqual(expect.arrayContaining(["-c:v", "-b:a"]));
    const base = today({}, lowAudio)[0].args;
    const o = findOverrides(base, [
      { op: "set", option: "-b:a", value: "192k" },
      { op: "set", option: "-crf", value: "30" },
      { op: "add", option: "-g", value: "250" },
      { op: "add", option: "-map", value: "0:s?" },
    ], auto);
    expect(o.map((x) => [x.change.option, x.kind])).toEqual([
      ["-b:a", "automatic"],
      ["-crf", "tool"],
    ]);
    expect(o[0].text).toMatch(/chosen automatically/);
  });

  it("adding a second value for a single-value option counts as overriding it", () => {
    const o = findOverrides(today()[0].args, [{ op: "add", option: "-crf", value: "20" }, { op: "add", option: "-movflags", value: "+frag_keyframe" }]);
    expect(o.map((x) => [x.change.option, x.kind])).toEqual([["-crf", "tool"], ["-movflags", "tool"]]);
  });
});

describe("an edited command back into card changes", () => {
  const base = today()[0].args;
  const edit = (f: (a: string[]) => void) => {
    const a = [...base];
    f(a);
    return a;
  };

  it("no edit, set, remove, add", () => {
    expect(changesFromEdit(base, [...base])).toEqual({ ok: true, changes: [] });
    const edited = edit((a) => {
      a[a.indexOf("-crf") + 1] = "26";
      a.splice(a.indexOf("-tune"), 2);
      a.push("-g", "250");
    });
    const r = changesFromEdit(base, edited);
    expect(r).toEqual({
      ok: true,
      changes: [
        { op: "set", option: "-crf", occurrence: 0, value: "26" },
        { op: "remove", option: "-tune", occurrence: 0 },
        { op: "add", option: "-g", value: "250", scope: "output" },
      ],
    });
    if (r.ok) expect(buildWithChanges(compressHevc, { path: IN }, opts(), null, r.changes)[0].args).toEqual(edited);
  });

  it("reordering needs a custom tool", () => {
    const edited = edit((a) => {
      const i = a.indexOf("-crf");
      const pair = a.splice(i, 2);
      a.splice(a.indexOf("-i") + 2, 0, ...pair);
    });
    const r = changesFromEdit(base, edited);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.needsCustomTool).toMatch(/reordered/);
  });

  it("rewriting filter text needs a custom tool; removing a filter is fine", () => {
    const withVf = ["-i", IN, "-vf", "scale=1280:-2", "-c:v", "libx264", "-crf", "20"];
    const r = changesFromEdit(withVf, ["-i", IN, "-vf", "scale=640:-2", "-c:v", "libx264", "-crf", "20"]);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.needsCustomTool).toMatch(/filter/);
    expect(changesFromEdit(withVf, ["-i", IN, "-c:v", "libx264", "-crf", "20"])).toEqual({ ok: true, changes: [{ op: "remove", option: "-vf", occurrence: 0 }] });
  });

  it("changing the input needs a custom tool", () => {
    expect(changesFromEdit(base, edit((a) => (a[a.indexOf("-i") + 1] = "other.mp4"))).ok).toBe(false);
  });
});

describe("cards in the editor (stage 5b)", () => {
  it("the card's command is the tool's own command for a typical file, with {input}", () => {
    const base = cardBaseArgs(compressHevc, {})!;
    expect(base.ext).toBe("mp4");
    expect(base.args).toEqual(plusAppleTag(batFfmpegArgs("CPU_Cartoon.bat").args).map((a) => (a === IN ? "{input}" : a)));
  });

  it("confirming covers the final command: same changes = same key; other changes or settings ask again", () => {
    const a = cardCommandKey(compressHevc, {}, [{ op: "set", option: "-crf", value: "30" }]);
    expect(cardCommandKey(compressHevc, {}, [{ op: "set", option: "-crf", value: "30" }])).toBe(a);
    expect(cardCommandKey(compressHevc, {}, [{ op: "set", option: "-crf", value: "31" }])).not.toBe(a);
    expect(cardCommandKey(compressHevc, { content: "video" }, [{ op: "set", option: "-crf", value: "30" }])).not.toBe(a);
    // A change that ends in the same command as no change is the same command.
    expect(cardCommandKey(compressHevc, {}, [{ op: "set", option: "-crf", value: "34" }])).toBe(cardCommandKey(compressHevc, {}, []));
  });

  it("automatic choices known without a file (Shrink)", () => {
    const auto = staticAutomatic(compressHevc, {}).map((a) => a.option);
    expect(auto).toEqual(expect.arrayContaining(["-map", "-b:a", "-c:v", "-metadata:s"]));
    expect(staticAutomatic(compressHevc, { aboveSource: true }).map((a) => a.option)).not.toContain("-b:a");
    const base = cardBaseArgs(compressHevc, {})!.args;
    const o = findOverrides(base, [{ op: "set", option: "-b:a", value: "320k" }, { op: "set", option: "-metadata:s:a:0", value: "title=x" }], staticAutomatic(compressHevc, {}));
    expect(o.map((x) => x.kind)).toEqual(["automatic"]); // Shrink writes no title tag without a scanned file
  });

  it("marks the changed rows and lists removed ones", () => {
    const base = ["-i", "{input}", "-c:v", "libx265", "-crf", "34", "-tune", "animation"];
    const edited = ["-i", "{input}", "-c:v", "libx265", "-crf", "30", "-g", "250"];
    const r = changedRows(base, edited);
    expect(r.changed).toEqual([2, 3]); // -crf 30 and -g 250
    expect(r.removed.map((x) => x.option)).toEqual(["-tune"]);
  });
});
