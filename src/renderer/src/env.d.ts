import type { SpicyApi } from "../../shared/ipc";

declare global {
  interface Window {
    /** Provided by the preload script. The only way the window talks to the main process. */
    spicy: SpicyApi;
  }
}

export {};
