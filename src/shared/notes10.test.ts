// docs/10 M2 and M3 (owner, 2026-11-25): the final texts for card changes that couldn't be applied
// and for pasted / imported commands.
import { describe, expect, it } from "vitest";
import { applyToText, CHANGE_PROBLEM, type RowChange } from "./commandRows";
import { commandsFromBat, parseCommand } from "./customTools";

const CMD = "ffmpeg -i {input} -c:a aac -b:a 128k -an {output}";
const problems = (...changes: RowChange[]) => applyToText(CMD, changes).problems;

describe("M2: “[Setting] wasn't changed: …” for each kind of change that can't be applied", () => {
  it("adding or removing an input file", () => {
    const text = "“-i” wasn't changed: a change can't add or remove an input file.";
    expect(problems({ op: "add", option: "-i", value: "music.mp3" })).toEqual([text]);
    expect(problems({ op: "remove", option: "-i" })).toEqual([text]);
  });
  it("removing a setting the command no longer has", () => {
    expect(problems({ op: "remove", option: "-ac" })).toEqual(["“Channels” wasn't changed: this command no longer has a channels setting."]);
  });
  it("giving a value to an on/off setting", () => {
    expect(problems({ op: "set", option: "-an", value: "1" })).toEqual(["“No audio” wasn't changed: it's an on/off setting and takes no value."]);
  });
  it("changing a locked part (your file)", () => {
    expect(problems({ op: "set", option: "-i", value: "other.mp4" })).toEqual(["“-i” wasn't changed: this part of the command is locked."]);
  });
  it("setting a value the command no longer has: it is added instead", () => {
    const r = applyToText(CMD, [{ op: "set", option: "-ac", value: "2" }]);
    expect(r.problems).toEqual(["“Channels” was added instead: this command no longer had a channels setting."]);
    expect(r.result).toContain("-ac 2");
  });
  it("two changes on one setting: the first wins", () => {
    const r = applyToText(CMD, [
      { op: "set", option: "-b:a", value: "96k" },
      { op: "set", option: "-b:a", value: "64k" },
    ]);
    expect(r.problems).toEqual(["“Audio bitrate” wasn't changed: another change already sets it."]);
    expect(r.result).toContain("-b:a 96k");
  });
  it("the seventh text (your file can't be removed) follows the same template", () => {
    // Not reachable today: removing -i is refused earlier with the input text above.
    expect(CHANGE_PROBLEM.yourFile("-i")).toBe("“-i” wasn't changed: your file ({input}) can't be removed.");
  });
});

describe("M3: pasted or imported commands", () => {
  const batWarning = (v: string) => `This command still contains a Windows batch-file variable (${v}). Replace it with a fixed value before using it here.`;
  it("a BAT variable left in the command", () => {
    expect(commandsFromBat('ffmpeg -i "%~1" -vf "scale=%WIDTH%:-2" "%~n1_small.mp4"')[0].parsed.warnings).toEqual([batWarning("%WIDTH%")]);
  });
  it("a second input that is a BAT variable is pointed out once", () => {
    expect(parseCommand('ffmpeg -i "%~1" -i "%~2" -map 1:a "%~n1_x.mp4"', { bat: true }).warnings).toEqual([batWarning("%~2")]);
  });
  it("a fixed second input", () => {
    expect(parseCommand('ffmpeg -i a.mp4 -i "C:\\Music\\intro.mp3" -map 1:a out.mp4').warnings).toEqual(['The second input "intro.mp3" stays the same for every file.']);
  });
});
