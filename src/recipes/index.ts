// All recipes. Adding a tool = adding one file and one line here.

import { audioExtract, audioNormalize, audioRepair, audioReplace, audioRemove } from "./audioTools";
import { compressHevc } from "./compressHevc";
import { publishUpload } from "./publishUpload";
import { changeContainer } from "./changeContainer";
import { deckButton, deckScreensaver, deckSliceKeys, deckStencil } from "./streamDeck";
import { subtitlesExtract } from "./subtitlesExtract";
import { subtitlesAdd } from "./subtitlesAdd";
import { webpExtractFrames, webpLoopCount, webpRebuild } from "./webpTools";
import { alphaProres, stingerAddAudio, stingerSound, transparentWebm } from "./transparent";
import { frameSlice, frameStitch, iconPreviews, imageToJpeg, spriteSlice } from "./frames";
import { convertImages } from "./convertImages";
import { voiceEffects } from "./voiceEffects";
import type { Recipe } from "./types";

export const RECIPES: Recipe[] = [
  compressHevc,
  publishUpload,
  audioExtract,
  audioNormalize,
  audioRepair,
  audioReplace,
  audioRemove,
  voiceEffects,
  changeContainer,
  subtitlesExtract,
  subtitlesAdd,
  deckScreensaver,
  deckSliceKeys,
  deckButton,
  deckStencil,
  webpExtractFrames,
  webpRebuild,
  webpLoopCount,
  spriteSlice,
  transparentWebm,
  alphaProres,
  stingerAddAudio,
  stingerSound,
  frameSlice,
  frameStitch,
  imageToJpeg,
  iconPreviews,
  convertImages,
];

export function getRecipe(id: string): Recipe | undefined {
  return RECIPES.find((r) => r.id === id);
}

// Kept in its own file (no imports) so shared/output.ts can use it without an import loop.
export { KNOWN_OUTPUT_PREFIXES } from "./outputPrefixes";
