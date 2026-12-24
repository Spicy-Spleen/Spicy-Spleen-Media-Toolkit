import { describe, expect, it } from "vitest";
import { INITIAL_LOOK, panTo, placement, zoomTo } from "./compareLook";

describe("Compare's zoom and panning (one state for both sides)", () => {
  it("every opening starts at 1x, centred, the whole frame in the box", () => {
    expect(INITIAL_LOOK).toEqual({ zoom: 1, pan: { x: 0.5, y: 0.5 } });
    expect(placement(INITIAL_LOOK, 485, 361)).toEqual({ width: 485, height: 361, left: 0, top: 0 });
  });
  it("the owner's repro: 4x and panned, then reopened, is the starting look again (not kept)", () => {
    const zoomed = panTo(zoomTo(INITIAL_LOOK, 4), { x: 0.9, y: 0.1 });
    expect(zoomed).toEqual({ zoom: 4, pan: { x: 0.9, y: 0.1 } });
    expect(INITIAL_LOOK).toEqual({ zoom: 1, pan: { x: 0.5, y: 0.5 } }); // the start can't be changed by use
  });
  it("one look places every picture the same way (both sides share it)", () => {
    const look = panTo(zoomTo(INITIAL_LOOK, 2), { x: 0.25, y: 0.75 });
    expect(placement(look, 400, 300)).toEqual({ width: 800, height: 600, left: -100, top: -225 });
  });
  it("back to 1x re-centres; panning at 1x does nothing; pan stays inside the picture", () => {
    expect(zoomTo(panTo(zoomTo(INITIAL_LOOK, 4), { x: 1, y: 0 }), 1)).toEqual(INITIAL_LOOK);
    expect(panTo(INITIAL_LOOK, { x: 0, y: 0 })).toBe(INITIAL_LOOK);
    expect(panTo(zoomTo(INITIAL_LOOK, 2), { x: -3, y: 9 }).pan).toEqual({ x: 0, y: 1 });
    expect(zoomTo(panTo(zoomTo(INITIAL_LOOK, 2), { x: 0.2, y: 0.3 }), 4).pan).toEqual({ x: 0.2, y: 0.3 });
  });
});
