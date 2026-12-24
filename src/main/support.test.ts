import { describe, expect, it, vi } from "vitest";
import { SUPPORT_URL } from "../shared/links";
import { KOFI_URL, openSupportPage } from "./support";

describe("Support on Ko-fi", () => {
  it("is the owner's exact Ko-fi address", () => {
    expect(SUPPORT_URL).toBe("https://ko-fi.com/spicyspleen");
    expect(KOFI_URL).toBe(SUPPORT_URL);
  });

  it("opens only that address, once, in the default browser", async () => {
    const open = vi.fn(async (_url: string) => {});
    await openSupportPage(open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("https://ko-fi.com/spicyspleen");
  });
});
