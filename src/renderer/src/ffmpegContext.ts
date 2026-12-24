import { createContext, useContext } from "react";

/** What every screen may need to know about the FFmpeg and graphics card in use, without passing it down each time. */
export interface FfmpegInUse {
  /** Which FFmpeg is used now ("" = none yet): a file it couldn't read is read again when this changes. */
  key: string;
  /** Shrink's gray GPU line: why no graphics card works, in a few words; null while testing or when one works. */
  gpuWhy: string | null;
  openSettings: () => void;
}

export const FfmpegContext = createContext<FfmpegInUse>({ key: "", gpuWhy: null, openSettings: () => {} });
export const useFfmpeg = () => useContext(FfmpegContext);
