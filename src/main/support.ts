// "Support on Ko-fi" (About page, owner 2026-11-25): opens the owner's Ko-fi page in the user's
// default browser, never inside the app window. The window only asks "open the support page"; it
// never sends an address, so nothing else can be opened this way.

import { SUPPORT_URL } from "../shared/links";

export const KOFI_URL = "https://ko-fi.com/spicyspleen";

/** Opens the support page with `openExternal` (Electron's shell.openExternal in the app). Only this exact URL. */
export async function openSupportPage(openExternal: (url: string) => Promise<void>): Promise<void> {
  if (SUPPORT_URL !== KOFI_URL) throw new Error(`Support link is not the approved address: ${SUPPORT_URL}`);
  await openExternal(KOFI_URL);
}
