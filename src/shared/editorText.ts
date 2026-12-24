// Every piece of text the My Tools command editor shows of its own (stage 5c), in one place so
// docs/07_Option_Wording.md (scripts/option-wording.js) lists exactly what people see.
// The options' own names, explanations and notes live in commandOptions.ts; warnings computed
// from a command live in commandRows.ts and cardChanges.ts (the export shows examples of them).

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const EDITOR_TEXT = {
  rows: {
    heading: "Options",
    hint: "Change a value here or in the command above; both stay in step.",
    changed: "Changed",
    on: "On",
    off: "Off",
    onBoxTitle: "Take this option out of the command",
    offBoxTitle: "Put it back where it was",
    offNote: "Taken out of the command. Click the ✕ to put it back where it was.",
    other: "Other…",
    notFound: "not found on this PC",
    /** Orange label on a dropdown's generally recommended value. */
    recommended: "Recommended",
    removedIntro: "Taken out of the tool's command:",
  },
  rowTitles: {
    input: "Input",
    secondInput: "Second input",
    output: "Output format",
    raw: "Not read",
    unknownFlag: "Switch",
    unknownOption: "Option",
  },
  rowExplain: {
    input: "Each file you add goes here.",
    inputPasted: "The file named in your command; each file you add replaces it.",
    secondInput: "This file stays the same for every file you add.",
    output: "The app names each new file and never writes over an existing one.",
    rawSuffix: "Kept exactly as written.",
    unknownFlag: "Not on the app's list; kept as written.",
    unknownOption: "Not on the app's list; the value is passed to FFmpeg as written.",
  },
  chips: {
    input: "your file",
    inputTitle: "Each file you add goes here",
    output: "new file",
    outputTitle: "The app's new output file (never over an existing one)",
  },
  outputLocked: (tool: string) => `set by ${tool}`,
  addOption: {
    button: "+ Add option",
    search: "Search, e.g. quality or -crf",
    fits: "Supported by this command's encoder",
    general: "General",
    other: "Not for this command or this PC",
    none: "No option matches. You can also type any option into the command.",
    showAll: "Show all options",
    only: (family: string) => `${family} only`,
    forFamilies: (families: string) => `For ${families}`,
    notDetected: "not detected",
    commandUses: (enc: string) => `this command uses ${enc}`,
    close: "Close",
    added: (name: string) => `Added ${name}. Change the value in its row.`,
  },
  /** The "+3 advanced changes" note and its button in a tool opened from a card. */
  toolScreen: {
    count: (n: number) => `+${plural(n, "advanced change")}`,
    from: (card: string) => `from "${card}": `,
    runWithout: "Run without advanced changes",
    runWithoutTitle: "Use the tool's own command this time; the card keeps its changes",
    runningWithout: (card: string | null) =>
      card
        ? `Running without advanced changes. The card "${card}" still has them; remove them for good with Edit in Command Builder.`
        : "Running without advanced changes.",
  },
  /** Escape in an editor with changes (docs/36 #7). */
  discard: {
    title: "Discard your changes?",
    text: "You changed something here that isn't saved yet.",
    discard: "Discard changes",
    keep: "Keep editing",
  },
  /** "Only run commands you understand or trust". */
  confirm: {
    title: "Only run commands you understand or trust",
    toolIntro:
      "This tool runs the command below with FFmpeg. FFmpeg can read and write files, network addresses and devices, so a command from someone else could write somewhere unexpected or produce a broken file. Run it only if you understand it, or trust where it came from.",
    cardIntro: (tool: string, n: number) => `This card changes ${tool}'s own command with ${plural(n, "advanced change")}. This is the command it runs (shown for a typical file).`,
    footer:
      "The app fills in {input} with each file and {output} with a new file name, writes to a .partial file first and never overwrites anything. You'll be asked again if the command changes.",
    cancel: "Cancel",
    ok: "I understand, run it",
  },
  /** Edit… on a tool card (a saved preset of Shrink or another tool). */
  card: {
    heading: (name: string) => `Edit “${name}”`,
    badge: (tool: string) => `Preset · ${tool}`,
    settingsLabel: (tool: string) => `${tool} settings`,
    openInTool: (tool: string) => `Open in ${tool}`,
    settingsNote: (tool: string, name: string) => `Change the card's ${tool} settings there, then press Update “${name}” in its Preset row.`,
    unsavedNote: " Unsaved edits here are not included.",
    commandNote: (tool: string, withChanges: boolean) =>
      `${tool}'s command for these settings, shown for a typical file${withChanges ? ", with your advanced changes" : ""}. ` +
      `For each file, ${tool} still adapts the command (tracks, your file's bitrate limits, track names); your changes are added on top.`,
    summary: (n: number, list: string) => `${plural(n, "advanced change")}: ${list}`,
    noChanges: (tool: string) => `No advanced changes: the card runs ${tool}'s own command.`,
    cantKeep: (tool: string, reason: string) => `This edit can't be kept on a ${tool} card. ${reason}`,
    cantKeepHelp: (tool: string) =>
      `Save it as a new custom tool instead (the card stays as it was), or undo the edit. A custom tool runs exactly this command and no longer follows ${tool}'s settings.`,
    saveAsCustom: "Save as new custom tool",
    noCommand: (tool: string) => `${tool} only writes its command once it has seen a file, so this card's command can't be edited here.`,
    deleteAsk: (name: string, tool: string) => `Delete “${name}”? It is removed from Command Builder and from the Preset list of ${tool}. Files made with it are not touched.`,
    keep: "Keep it",
    delete: "Delete",
    deleteButton: "Delete…",
    cancel: "Cancel",
    save: "Save card",
    saveBlocked: "This edit can't be kept on the card",
    saved: (name: string, n: number) =>
      n
        ? `Saved "${name}" with ${plural(n, "advanced change")}. You'll be asked to confirm its command before it next runs.`
        : `Saved "${name}" (no advanced changes: it runs exactly as the tool's own settings).`,
    savedAsTool: (name: string) => `Saved a new custom tool "${name}". The card was not changed. You'll be asked to confirm the command before it first runs.`,
    customName: (name: string) => `${name} (custom)`,
    customDescription: (tool: string, card: string) => `From the ${tool} card "${card}"`,
    customNotes: (tool: string, card: string, reason: string) =>
      `Made from the ${tool} card "${card}" with edits a card can't store (${reason}). It no longer follows ${tool}'s settings or adapts to each file's tracks and bitrate limits.`,
  },
  /** My Tools list. */
  list: {
    cardChanges: (n: number) => `+${plural(n, "advanced change")}`,
    editTitle: "See and change its command, name or color",
  },
  /** "Test command": the command on a generated 1-second clip, to a null output (stage 5d). */
  test: {
    button: "Test command",
    title: "Runs the command on a 1-second test clip the app makes (picture and stereo sound). Your files are not touched.",
    running: "Testing…",
    works: "Passed: FFmpeg ran the command on a 1-second test clip without errors.",
    failed: "Didn't work on the test clip:",
    note: "The test clip has one video and one stereo audio track, no subtitles; a command that needs more may fail here but work on your files.",
  },
  /** "Test 30 seconds" in the custom tool editor: a real file, 30 seconds, into a temporary folder. */
  testRun: {
    button: "Test 30 seconds…",
    title: "Runs 30 seconds of a file you choose, into a temporary folder: from about a third of the way in for files over 2 minutes, otherwise from the start",
    running: "Testing… (cancel)",
    worked: (from: string | null, size: string) =>
      `The 30-second test worked (${from ? `started at ${from}, about a third of the way in` : "from the start"}): ${size}.`,
  },
  /** A file skipped before running because the command needs a track it doesn't have (stage 5d). */
  missingTrack: {
    video: "This tool needs a video; this file is audio only.",
    audio: "This tool needs audio; this file has no sound.",
    subtitles: "This tool needs subtitles; this file has none.",
    nth: (kind: string, n: number, has: number) => `This tool needs ${kind} track ${n}; this file has ${has}.`,
  },
  /** Shown on a file's row when the command asks for more audio channels than the file has (run time). */
  channelsAbove: (asked: number, source: number) =>
    `Your file has ${source} audio channel${source === 1 ? "" : "s"}. ${asked} won't make real surround sound, only a bigger file.`,
};
