import { describe, expect, it } from "vitest";
import { changeText, renameAgainHeadline } from "./renameAgain";

describe("Rename again wording", () => {
  it("headline: nothing changed / something changed", () => {
    expect(renameAgainHeadline([], 26)).toBe("Rename again: the same 26 files, nothing changed since. Check the names and press Rename.");
    expect(renameAgainHeadline([], 1)).toBe("Rename again: the same 1 file, nothing changed since. Check the names and press Rename.");
    expect(renameAgainHeadline([{ path: "C:\\a\\x.mkv", kind: "missing" }], 3)).toBe(
      "Rename again: 1 thing changed since this job. Check the list below and the new names.",
    );
  });
  it("one line per change, by file name", () => {
    expect(changeText({ path: "C:\\TV\\Ep 01.mkv", kind: "missing" })).toBe("Ep 01.mkv: no longer there (moved, renamed or deleted since). Left out.");
    expect(changeText({ path: "C:\\TV\\Ep 02.mkv", kind: "changed" })).toBe("Ep 02.mkv: changed since this job (different size or date). Check its new name.");
    expect(changeText({ path: "C:\\TV\\Ep 03.en.srt", kind: "subtitle-missing" })).toBe(
      "Ep 03.en.srt: this subtitle is no longer there, so it won't travel with its video.",
    );
  });
});
