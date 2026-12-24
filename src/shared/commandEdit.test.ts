import { describe, expect, it } from "vitest";
import { addOptionList, channelWarnings, defaultValue, switchOff, switchOn, withOffRows } from "./commandEdit";
import { optionInfo } from "./commandOptions";
import { parseRows } from "./commandRows";
import { parseProbe } from "./probe";

const row = (text: string, option: string, n = 0) => parseRows(text).filter((r) => r.option === option)[n];

describe("rows switched off stay in place (stage 5c)", () => {
  const text = "ffmpeg -i {input} -c:v libx264 -crf 20 -an -movflags +faststart {output}";

  it("switching off and on again gives back exactly the same command", () => {
    for (const opt of ["-c:v", "-crf", "-an", "-movflags"]) {
      const r = switchOff(text, row(text, opt), [])!;
      expect(r.text).not.toContain(` ${opt} `);
      expect(switchOn(r.text, r.offs[0], r.offs).text).toBe(text);
    }
  });

  it("the off row is shown where it was", () => {
    const r = switchOff(text, row(text, "-crf"), [])!;
    const shown = withOffRows(parseRows(r.text), r.offs).map((x) => ("off" in x ? `off ${x.off.option}` : (x.row.option ?? x.row.kind)));
    expect(shown).toEqual(["-i", "-c:v", "off -crf", "-an", "-movflags", "output"]);
  });

  it("neighbouring rows off, back on in any order: all back where they were", () => {
    const order = ["-crf", "-an", "-movflags"];
    let st = { text, offs: [] as ReturnType<typeof switchOff> extends infer R ? (R extends { offs: infer O } ? O : never) : never };
    for (const o of order) st = switchOff(st.text, row(st.text, o), st.offs)!;
    expect(st.text).toBe("ffmpeg -i {input} -c:v libx264 {output}");
    for (const perm of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1]]) {
      let s2 = st;
      for (const k of perm) s2 = switchOn(s2.text, s2.offs.find((x) => x.option === order[k])!, s2.offs);
      expect(s2.text).toBe(text);
      expect(s2.offs).toEqual([]);
    }
    // Shown in the old order while off.
    const shown = withOffRows(parseRows(st.text), st.offs).map((x) => ("off" in x ? x.off.option : (x.row.option ?? x.row.kind)));
    expect(shown).toEqual(["-i", "-c:v", "-crf", "-an", "-movflags", "output"]);
  });

  it("repeated -map: the second one goes back between the others", () => {
    const t = "ffmpeg -i {input} -map 0:v -map 0:a? -map 0:s? -c copy {output}";
    const r = switchOff(t, row(t, "-map", 1), [])!;
    expect(r.text).toBe("ffmpeg -i {input} -map 0:v -map 0:s? -c copy {output}");
    expect(switchOn(r.text, r.offs[0], r.offs).text).toBe(t);
  });

  it("a multi-line command keeps its lines", () => {
    const t = "ffmpeg -i {input} ^\n  -crf 20 ^\n  -preset slow ^\n  {output}";
    const r = switchOff(t, row(t, "-crf"), [])!;
    expect(r.text.split("\n")).toHaveLength(4);
    expect(switchOn(r.text, r.offs[0], r.offs).text).toContain("-crf 20");
  });
});

describe("+ Add option", () => {
  it("options that fit the command's encoder come first; those for other encoders last", () => {
    const rows = parseRows("ffmpeg -i {input} -c:v hevc_nvenc -c:a aac {output}");
    const list = addOptionList(rows);
    const fit = (o: string) => list.find((c) => c.option === o)?.fit;
    expect(fit("-cq")).toBe("fits");
    expect(fit("-preset")).toBe("fits");
    expect(fit("-crf")).toBe("other");
    expect(fit("-global_quality")).toBe("other");
    expect(fit("-movflags")).toBe("general");
    const firstOther = list.findIndex((c) => c.fit === "other");
    expect(list.slice(0, list.findIndex((c) => c.fit !== "fits")).every((c) => c.fit === "fits")).toBe(true);
    expect(list.slice(firstOther).every((c) => c.fit === "other")).toBe(true);
    // Already in the command: not offered again (except repeatable ones).
    expect(fit("-c:v")).toBeUndefined();
    expect(addOptionList(parseRows("ffmpeg -i {input} -map 0 {output}")).some((c) => c.option === "-map")).toBe(true);
  });

  it("search matches the name, the option or the explanation", () => {
    const rows = parseRows("ffmpeg -i {input} {output}");
    expect(addOptionList(rows, "quality").map((c) => c.option)).toEqual(expect.arrayContaining(["-crf", "-cq"]));
    expect(addOptionList(rows, "-ss").map((c) => c.option)).toContain("-ss");
    expect(addOptionList(rows, "track tag")[0].option).toBe("-metadata:s:a:0");
  });

  it("sensible starting values", () => {
    const x265 = parseRows("ffmpeg -i {input} -c:v libx265 {output}");
    const nv = parseRows("ffmpeg -i {input} -c:v hevc_nvenc {output}");
    expect(defaultValue(optionInfo("-crf")!, x265, {})).toBe("28");
    expect(defaultValue(optionInfo("-preset")!, x265, {})).toBe("medium");
    expect(defaultValue(optionInfo("-preset")!, nv, {})).toBe("p4");
    expect(defaultValue(optionInfo("-b:a")!, x265, {})).toBe("192k");
    expect(defaultValue(optionInfo("-an")!, x265, {})).toBeUndefined();
    expect(defaultValue(optionInfo("-c:v")!, x265, { encoders: ["libx264"] })).toBe("libx264");
  });
});

describe("run time: more channels than the source", () => {
  const stereo = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "aac", channels: 2 }] });
  it("warns when -ac asks for more channels than the file has", () => {
    expect(channelWarnings(["-i", "x", "-c:a", "aac", "-ac", "6"], stereo)).toEqual([
      {
        level: "warning",
        text: "Your file has 2 audio channels. 6 won't make real surround sound, only a bigger file.",
        fix: { label: "Use 2 channels", row: { option: "-ac", occurrence: 0, value: "2" } },
      },
    ]);
    expect(channelWarnings(["-i", "x", "-ac", "2"], stereo)).toEqual([]);
    expect(channelWarnings(["-i", "x", "-ac", "6"], null)).toEqual([]);
  });
});
