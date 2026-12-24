/**
 * Name prefixes the app (and the old BATs) put on outputs. Files starting with these are
 * skipped when a folder is added, so converted files are not converted again.
 */
/** Folders the app writes into, never entered when a whole folder tree is added (Convert images). */
export const OWN_OUTPUT_FOLDERS = ["Converted_Images"];

export const KNOWN_OUTPUT_PREFIXES = [
  "CPU_Cartoon_", "CPU_Video_", "NVENC_Cartoon_", "NVENC_Video_", "Radeon_Cartoon_", "Radeon_Video_",
  "Intel_Cartoon_", "Intel_Video_", "Transparent_", "ALPHA_", "Audio_", "RepairedStereo_", "ReplacedAudio_", "remux_", "Subs_", "Subtitled_", "NoSound_",
];
