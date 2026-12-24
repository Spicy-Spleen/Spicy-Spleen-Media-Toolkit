// docs/27 #5: one tab per tool. A request (link, preset, wizard) opens the tool's own tab; the stencil is a page
// in the same section; a hidden tool's own tab opens (and shows) for its preset.
import { describe, expect, it } from "vitest";
import { tabFor } from "./SectionScreen";

const streamDeck = ["deck-screensaver", "deck-button", "deck-slice-keys", "sprite-slice", "webp-loop-count", "deck-stencil", "webp-extract-frames", "webp-rebuild"].map((id) => ({ id }));

describe("tabFor", () => {
  it("opens each tool's own tab, the stencil page included", () => {
    for (const id of ["deck-screensaver", "deck-slice-keys", "sprite-slice", "deck-stencil"]) expect(tabFor(streamDeck, id)).toEqual({ tab: id });
  });
  it("opens hidden ones too (a preset for Extract frames still opens it)", () => {
    expect(tabFor(streamDeck, "webp-extract-frames")).toEqual({ tab: "webp-extract-frames" });
  });
  it("ignores a tool from another section", () => {
    expect(tabFor(streamDeck, "compress-hevc")).toBeNull();
  });
});
