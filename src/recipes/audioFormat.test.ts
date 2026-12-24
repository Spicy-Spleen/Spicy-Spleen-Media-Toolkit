import { describe, expect, it } from "vitest";
import { IN } from "../../test/batArgs";
import { channelsOf, clearerVoicesPan, opusPlan } from "../shared/audioLayouts";
import { parseProbe, type ProbeInfo } from "../shared/probe";
import { compressHevc } from "./compressHevc";
import { resolveOptions } from "./options";
import type { OptionValues } from "./types";

const build = (chosen: OptionValues, probe: ProbeInfo | null) =>
  compressHevc.build({ path: IN }, resolveOptions(compressHevc, chosen), probe)[0];
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

/** Audio tracks as [codec, channels, layout, language]. */
function probeWith(...tracks: [string, number, string | null, string | null][]): ProbeInfo {
  return parseProbe({
    streams: [
      { codec_type: "video", codec_name: "h264" },
      ...tracks.map(([codec_name, channels, channel_layout, lang]) => ({
        codec_type: "audio",
        codec_name,
        channels,
        ...(channel_layout ? { channel_layout } : {}),
        tags: lang ? { language: lang } : {},
      })),
    ],
  });
}

/** Parses "pan=stereo|FL=0.45*c2+...|FR=..." into weights per output side. */
function panWeights(pan: string, divideBy = 1): { FL: Record<string, number>; FR: Record<string, number> } {
  const out = { FL: {} as Record<string, number>, FR: {} as Record<string, number> };
  for (const part of pan.replace(/^pan=stereo\|/, "").split("|")) {
    const [side, expr] = part.split("=") as ["FL" | "FR", string];
    for (const term of expr.split("+")) {
      const [w, c] = term.split("*");
      out[side][c] = Math.round((Number(w) / divideBy) * 1000) / 1000;
    }
  }
  return out;
}

/** Clearer voices is raised by a fixed gain to match Stereo's loudness; the balance is checked without it. */
const G = Math.pow(10, 7.7 / 20);

describe("clearer voices downmix uses every channel, for both 5.1 layouts", () => {
  for (const layout of ["5.1", "5.1(side)"]) {
    it(layout, () => {
      const names = channelsOf(layout, 6)!;
      const w = panWeights(clearerVoicesPan(names), G);
      // c0 FL, c1 FR, c2 FC, c3 LFE, c4 BL/SL, c5 BR/SR
      expect(w.FL).toEqual({ c0: 0.25, c2: 0.45, c3: 0.12, c4: 0.18 });
      expect(w.FR).toEqual({ c1: 0.25, c2: 0.45, c3: 0.12, c5: 0.18 });
      const used = new Set([...Object.keys(w.FL), ...Object.keys(w.FR)]);
      expect([...used].sort()).toEqual(["c0", "c1", "c2", "c3", "c4", "c5"]);
      // Balance sums to 1 per side before the loudness gain (the clip guard follows in the recipe).
      expect(Object.values(w.FL).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
    });
  }

  it("7.1 shares the surround weight between side and back", () => {
    const w = panWeights(clearerVoicesPan(channelsOf("7.1", 8)!), G);
    expect(w.FL).toEqual({ c0: 0.25, c2: 0.45, c3: 0.12, c4: 0.09, c6: 0.09 });
    expect(w.FR).toEqual({ c1: 0.25, c2: 0.45, c3: 0.12, c5: 0.09, c7: 0.09 });
  });

  it("an unnamed 6-channel track is treated as 5.1", () => {
    expect(channelsOf(null, 6)).toEqual(["FL", "FR", "FC", "LFE", "BL", "BR"]);
  });
});

describe("Opus layout handling", () => {
  it("relabels side layouts (no sound moves) and refuses layouts Opus cannot hold", () => {
    expect(opusPlan("5.1", 6)).toEqual({ filter: null });
    expect(opusPlan("5.1(side)", 6)).toEqual({ filter: "channelmap=channel_layout=5.1" });
    expect(opusPlan("7.1", 8)).toEqual({ filter: null });
    expect(opusPlan("7.1(wide)", 8)).toBeNull();
    expect(opusPlan(null, 6)).toEqual({ filter: "channelmap=channel_layout=5.1" });
  });
});

describe("audio format option", () => {
  const surround51 = probeWith(["ac3", 6, "5.1(side)", "eng"]);

  it("Stereo (default) on a stereo track keeps the BATs' arguments exactly", () => {
    const args = build({}, probeWith(["aac", 2, "stereo", "eng"])).args.join(" ");
    expect(args).toContain("-map 0:a:0? -c:a aac -b:a 128k -ac 2 -ar 48000 -map 0:s?");
    expect(args).not.toContain("-filter:a");
  });

  it("Stereo on a surround track: the BATs' mix plus LFE, then the clip guard", () => {
    const args = build({}, surround51).args;
    expect(args.join(" ")).toContain("-c:a aac -b:a 128k -ac 2 -ar 48000 -filter:a:0 aformat=sample_fmts=fltp,pan=stereo|");
    expect(after(args, "-filter:a:0")).toBe(
      "aformat=sample_fmts=fltp," +
        "pan=stereo|FL=1.0000*c0+0.7071*c2+0.5000*c3+0.7071*c4|FR=1.0000*c1+0.7071*c2+0.5000*c3+0.7071*c5," +
        "alimiter=limit=0.891:attack=5:release=100:level=0:latency=1",
    );
  });

  it("Clearer voices adds the downmix for surround tracks only", () => {
    const args = build({ audioFormat: "dialogue", audio: "all" }, probeWith(["ac3", 6, "5.1", "eng"], ["aac", 2, "stereo", "jpn"])).args;
    expect(after(args, "-filter:a:0")).toMatch(/^aformat=sample_fmts=fltp,pan=stereo\|FL=/);
    expect(args).not.toContain("-filter:a:1");
    expect(args.join(" ")).toContain("-c:a aac -b:a 128k -ac 2 -ar 48000");
  });

  it("Surround in MP4 uses AAC and keeps all channels", () => {
    const job = build({ audioFormat: "surround", surroundBitrate: "320k" }, surround51);
    expect(job.args.join(" ")).toContain("-c:a:0 aac -b:a:0 320k -ar:a:0 48000");
    expect(job.args).not.toContain("-ac");
    expect(job.output.ext).toBe("mp4");
  });

  it("Surround in MKV uses Opus, relabelling 5.1(side)", () => {
    const args = build({ audioFormat: "surround", container: "mkv" }, surround51).args;
    expect(args.join(" ")).toContain("-c:a:0 libopus -b:a:0 256k -ar:a:0 48000 -filter:a:0 channelmap=channel_layout=5.1");
  });

  it("Surround never goes above the source track's bitrate (default 256k)", () => {
    const at = (bps: number | null, chosen?: string) => {
      const p = probeWith(["opus", 6, "5.1", "eng"]);
      p.audio[0].bitRate = bps;
      return after(build({ audioFormat: "surround", container: "mkv", ...(chosen ? { surroundBitrate: chosen } : {}) }, p).args, "-b:a:0");
    };
    expect(at(null)).toBe("256k"); // unknown source: the chosen size
    expect(at(640_000)).toBe("256k");
    expect(at(192_000)).toBe("192k"); // owner's example
    expect(at(196_000)).toBe("192k"); // Bebop's 192k Opus tracks measure 194-196 kb/s (variable bitrate)
    expect(at(188_600)).toBe("192k");
    expect(at(168_000)).toBe("160k"); // never above the source
    expect(at(320_000, "384k")).toBe("320k");
    expect(at(320_000)).toBe("256k"); // the chosen size is lower: keep it
  });

  it("Surround: stereo tracks in the same file stay stereo AAC", () => {
    const args = build({ audioFormat: "surround", audio: "all", content: "video" }, probeWith(["dts", 6, "5.1", "eng"], ["aac", 2, "stereo", "eng"])).args;
    expect(args.join(" ")).toContain("-c:a:1 aac -b:a:1 192k -ac:a:1 2 -ar:a:1 48000");
  });

  it("Clearer voices and Surround on a stereo file say what it gets instead", () => {
    const stereo = probeWith(["aac", 2, "stereo", "eng"]);
    expect(build({ audioFormat: "dialogue" }, stereo).notices).toContainEqual({ level: "info", text: "This file is stereo, so Clearer voices can't be used. It stays standard stereo." });
    expect(build({ audioFormat: "surround" }, stereo).notices).toContainEqual({ level: "info", text: "This file has no surround audio, so it stays stereo." });
    expect(build({ audioFormat: "dialogue" }, surround51).warnings).toEqual([]);
    expect(build({ audioFormat: "dialogue" }, surround51).notices ?? []).toEqual([]);
  });

  it("Clearer voices is followed by the clip guard (it is raised to Stereo's loudness)", () => {
    expect(after(build({ audioFormat: "dialogue" }, surround51).args, "-filter:a:0")).toMatch(/^aformat=sample_fmts=fltp,pan=stereo.*,alimiter=limit=0\.891/);
  });

  it("Keep original copies, switching to MKV for codecs MP4 cannot hold", () => {
    const dts = build({ audioFormat: "copy" }, probeWith(["dts", 6, "5.1(side)", "eng"]));
    expect(dts.args.join(" ")).toContain("-map 0:a:0? -c:a copy");
    expect(dts.output.ext).toBe("mkv");
    expect(dts.notices).toContainEqual({ level: "info", text: "Saved as MKV: MP4 doesn't support the original DTS audio." });
    expect(build({ audioFormat: "copy" }, probeWith(["ac3", 6, "5.1", "eng"])).output.ext).toBe("mp4");
  });

  it("Keep original skips timing repair (it needs re-encoding) and says so", () => {
    const job = build({ audioFormat: "copy", timingRepair: true }, probeWith(["aac", 2, "stereo", "eng"]));
    expect(job.args).not.toContain("-af");
    expect(job.warnings).toContain("Audio timing repair skipped: Keep original copies the audio unchanged, and the repair needs to re-process it.");
  });

  it("timing repair is chained after the per-track filters", () => {
    const args = build({ audioFormat: "dialogue", timingRepair: true }, surround51).args;
    expect(after(args, "-filter:a:0")).toMatch(/^aformat=sample_fmts=fltp,pan=stereo.*,aresample=async=1:first_pts=0$/);
  });
});

describe("label untagged audio", () => {
  it("fills missing/und tags only, never overwrites a real tag", () => {
    const probe = probeWith(["aac", 2, "stereo", null], ["aac", 2, "stereo", "und"], ["aac", 2, "stereo", "jpn"]);
    const args = build({ audio: "all", labelUntagged: true }, probe).args.join(" ");
    expect(args).toContain("-metadata:s:a:0 language=eng -metadata:s:a:1 language=eng");
    expect(args).not.toContain("-metadata:s:a:2 language");
  });

  it("is off by default and uses the chosen language", () => {
    const probe = probeWith(["aac", 2, "stereo", null]);
    expect(build({}, probe).args.join(" ")).not.toContain("language=");
    expect(build({ labelUntagged: true, labelLanguage: "jpn" }, probe).args.join(" ")).toContain("-metadata:s:a:0 language=jpn");
  });

  it("with English, 'English only' counts untagged tracks as English", () => {
    const probe = probeWith(["aac", 2, "stereo", "jpn"], ["aac", 2, "stereo", null]);
    expect(build({ audio: "english" }, probe).needs).toEqual(["audio"]);
    const job = build({ audio: "english", labelUntagged: true }, probe);
    expect(job.needs).toEqual([]);
    expect(job.args.join(" ")).toContain("-map 0:a:1? -c:a aac");
  });
});
