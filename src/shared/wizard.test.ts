import { describe, expect, it } from "vitest";
import { getRecipe } from "../recipes";
import { resolveOptions } from "../recipes/options";
import type { EncoderId } from "../recipes/types";
import { parseProbe } from "./probe";
import { askedOrder, wizardStep, type WizardContext, type WizardResult } from "./wizard";

const twoTracks = parseProbe({
  streams: [
    { codec_type: "video", codec_name: "h264" },
    { codec_type: "audio", codec_name: "aac", tags: { language: "jpn" } },
    { codec_type: "audio", codec_name: "aac", tags: { language: "eng" } },
    { codec_type: "subtitle", codec_name: "ass", tags: { language: "eng" } },
  ],
});
const simple = parseProbe({ streams: [{ codec_type: "video", codec_name: "h264" }, { codec_type: "audio", codec_name: "aac" }] });

/** Walks the wizard, always answering with `pick(question)`; returns the questions asked and the end. */
function walk(ctx: WizardContext, pick: (id: string, values: string[]) => string) {
  const answers: Record<string, string> = {};
  const asked: string[] = [];
  for (let i = 0; i < 10; i++) {
    const s = wizardStep(answers, ctx);
    if (s.kind !== "question") return { asked, step: s };
    asked.push(s.question.id);
    answers[s.question.id] = pick(s.question.id, s.question.answers.map((a) => a.value));
  }
  throw new Error("wizard did not finish");
}

/** Every possible path through the wizard. */
function allPaths(ctx: WizardContext): { asked: string[]; end: ReturnType<typeof wizardStep> }[] {
  const out: { asked: string[]; end: ReturnType<typeof wizardStep> }[] = [];
  const go = (answers: Record<string, string>, asked: string[]) => {
    const s = wizardStep(answers, ctx);
    if (s.kind !== "question") return void out.push({ asked, end: s });
    for (const a of s.question.answers) go({ ...answers, [s.question.id]: a.value }, [...asked, s.question.id]);
  };
  go({}, []);
  return out;
}

const contexts: WizardContext[] = [
  { gpus: [], probes: [] },
  { gpus: ["nvenc", "qsv"] as EncoderId[], probes: [twoTracks] },
  { gpus: ["amf"] as EncoderId[], probes: [simple, twoTracks] },
];

describe("wizard", () => {
  it("never asks more than four questions, on every path (spec: done when)", () => {
    for (const ctx of contexts) {
      const paths = allPaths(ctx);
      expect(paths.length).toBeGreaterThan(20);
      for (const p of paths) expect(p.asked.length).toBeLessThanOrEqual(4);
    }
  });

  it("every result is a real tool, with option values that tool accepts unchanged", () => {
    for (const ctx of contexts) {
      for (const { end } of allPaths(ctx)) {
        if (end.kind !== "result") continue;
        const r: WizardResult = end.result;
        const recipe = getRecipe(r.recipeId);
        expect(recipe, r.recipeId).toBeDefined();
        const resolved = resolveOptions(recipe!, r.options);
        for (const [k, v] of Object.entries(r.options)) expect(resolved[k], `${r.recipeId}.${k}`).toBe(v);
        expect(r.reasons.length).toBeGreaterThan(0);
      }
    }
  });

  it("Shrink: anime, smallest, no GPU → the tested CPU setting; tracks question only with a real choice", () => {
    const end = walk({ gpus: [], probes: [simple] }, (id) => ({ goal: "shrink", content: "cartoon", look: "smaller" })[id]!);
    expect(end.asked).toEqual(["goal", "content", "look"]);
    expect(end.step).toMatchObject({ kind: "result", result: { recipeId: "compress-hevc", options: { content: "cartoon", quality: "smaller", encoder: "cpu", audio: "first", subtitles: "include" } } });
  });

  it("Shrink: 'Not sure' is live action; 'Done fast' uses the first working GPU (NVIDIA first); English only", () => {
    const end = walk({ gpus: ["qsv", "nvenc"], probes: [twoTracks] }, (id) => ({ goal: "shrink", content: "unsure", look: "fast", tracks: "english" })[id]!);
    expect(end.asked).toEqual(["goal", "content", "look", "tracks"]);
    if (end.step.kind !== "result") throw new Error();
    expect(end.step.result.options).toEqual({ content: "video", quality: "balanced", encoder: "nvenc", audio: "english", subtitles: "english" });
    expect(end.step.result.reasons[0]).toMatch(/safe general-purpose setting/);
  });

  it("the tracks question names the languages it found", () => {
    const s = wizardStep({ goal: "shrink", content: "video", look: "smaller" }, { gpus: [], probes: [twoTracks] });
    if (s.kind !== "question") throw new Error();
    expect(s.question.hint).toBe("Your files have audio in Japanese, English, subtitles in English.");
  });

  it("no 'Done fast' without a working GPU", () => {
    const s = wizardStep({ goal: "shrink", content: "video" }, { gpus: [], probes: [] });
    if (s.kind !== "question") throw new Error();
    expect(s.question.answers.map((a) => a.value)).toEqual(["smaller", "balanced", "higher"]);
  });

  it("Stream Deck: XL key tiles use Elgato's official layout; buttons ask about looping", () => {
    const keys = wizardStep({ goal: "deck", device: "xl", make: "keys" }, contexts[0]);
    expect(keys).toMatchObject({ kind: "result", result: { recipeId: "deck-slice-keys", options: { profile: "xl-official" } } });
    expect(wizardStep({ goal: "deck", device: "15", make: "button" }, contexts[0])).toMatchObject({ kind: "question", question: { id: "loop" } });
  });

  it("'What is this file?' opens Inspect; Back knows the order of the questions", () => {
    expect(wizardStep({ goal: "unsure" }, contexts[0])).toEqual({ kind: "open", screen: "inspect" });
    expect(askedOrder({ goal: "deck", device: "15", make: "button" }, contexts[0])).toEqual(["goal", "device", "make"]);
  });
});


describe("Tools plan step 1 (docs/25): the wizard never leads to a hidden tool", () => {
  it("every answer path ends at a tool that has a tab", () => {
    const ctxs: WizardContext[] = [
      { gpus: [], probes: [] },
      { gpus: ["nvenc"] as EncoderId[], probes: [twoTracks] },
      { gpus: [], probes: [simple] },
    ];
    const ends = new Set<string>();
    for (const ctx of ctxs) {
      const visit = (answers: Record<string, string>, depth: number) => {
        if (depth > 10) throw new Error("wizard did not finish");
        const s = wizardStep(answers, ctx);
        if (s.kind === "result") ends.add(s.result.recipeId);
        if (s.kind !== "question") return;
        for (const a of s.question.answers) visit({ ...answers, [s.question.id]: a.value }, depth + 1);
      };
      visit({}, 0);
    }
    expect(ends.has("deck-stencil")).toBe(true);
    for (const id of ends) expect(getRecipe(id)?.hidden, id).toBeFalsy();
  });
  it("the stencil answer keeps its layout and style", () => {
    const r = wizardStep({ goal: "deck", device: "15", make: "stencil" }, { gpus: [], probes: [] });
    expect(r.kind === "result" && r.result).toMatchObject({ recipeId: "deck-stencil", section: "streamdeck", options: { profile: "15-calibrated", style: "mask" } });
  });
});

describe("wizard: where the video is going", () => {
  it("Under a size limit leads to Prepare for Upload with the size limit chosen", () => {
    const end = walk({ gpus: [], probes: [simple] }, (id) => ({ goal: "publish", site: "size" })[id]!);
    expect(end.asked).toEqual(["goal", "site"]);
    expect(end.step).toMatchObject({ kind: "result", result: { recipeId: "publish-upload", options: { target: "size" }, suggestedName: "Under a size limit" } });
  });
});

describe("docs/26 A: Start's first question", () => {
  const goal = wizardStep({}, { gpus: [], probes: [] });
  const answers = goal.kind === "question" ? goal.question.answers : [];
  it("has eleven answers under three headings, each with one short line", () => {
    expect(answers.map((a) => a.label)).toEqual([
      "Make a video smaller", "Prepare a video for upload", "Cut the best parts from my clips", "Change file type",
      "Work with a video's sound", "Add or save subtitles", "Convert images", "Make something for a Stream Deck",
      "Make a see-through video for OBS", "Organize TV episodes", "What is this file?",
    ]);
    expect([...new Set(answers.map((a) => a.group))]).toEqual(["Video", "Pictures and streaming", "Files"]);
    for (const a of answers) expect(a.hint, a.label).toBeTruthy();
  });
  it("Clip Cutter and Media Organizer open straight away", () => {
    expect(wizardStep({ goal: "clips" }, contexts[0])).toEqual({ kind: "open", screen: "clips" });
    expect(wizardStep({ goal: "organize" }, contexts[0])).toEqual({ kind: "open", screen: "kodi" });
  });
  it("Change file type: MP4 unless every dropped file is already MP4", () => {
    const target = (paths?: string[]) => {
      const s = wizardStep({ goal: "remux" }, { gpus: [], probes: [], paths });
      return s.kind === "result" ? s.result.options.target : null;
    };
    expect(target()).toBe("mp4");
    expect(target([])).toBe("mp4");
    expect(target(["C:/v/a.mkv", "C:/v/b.MP4"])).toBe("mp4");
    expect(target(["C:/v/a.avi"])).toBe("mp4");
    expect(target(["C:/v/a.mp4", "C:/v/b.M4V"])).toBe("mkv");
  });
  it("sound has a fifth answer, Remove the sound", () => {
    const s = wizardStep({ goal: "audio" }, contexts[0]);
    // docs/27 #9: Give a voice an effect came after it, as the last answer.
    expect(s.kind === "question" && s.question.answers.at(-2)).toMatchObject({ value: "remove", label: "Remove the sound", hint: "Same video, no sound" });
    expect(wizardStep({ goal: "audio", need: "remove" }, contexts[0])).toMatchObject({ kind: "result", result: { recipeId: "audio-remove", section: "audio" } });
  });
  it("subtitles asks Save them from a video or Add them to a video", () => {
    const s = wizardStep({ goal: "subtitles" }, contexts[0]);
    expect(s.kind === "question" && s.question.answers.map((a) => a.label)).toEqual(["Save them from a video", "Add them to a video"]);
    expect(wizardStep({ goal: "subtitles", subs: "save" }, contexts[0])).toMatchObject({ result: { recipeId: "subtitles-extract", section: "utilities" } });
    expect(wizardStep({ goal: "subtitles", subs: "add" }, contexts[0])).toMatchObject({ result: { recipeId: "subtitles-add", section: "utilities" } });
    expect(wizardStep({ goal: "images" }, contexts[0])).toMatchObject({ result: { recipeId: "convert-images", section: "utilities" } });
  });
});

describe("Start walkthrough: what to do with the sound", () => {
  it("asks in plain words, each answer with a short line", () => {
    const s = wizardStep({ goal: "audio" }, contexts[0]);
    expect(s.kind === "question" && s.question.text).toBe("What do you want to do with the sound?");
    expect(s.kind === "question" && s.question.answers.map((a) => [a.value, a.label, a.hint])).toEqual([
      ["extract", "Save it as an audio file", "MP3 or M4A"],
      ["normalize", "Make MP3s louder or more even", "Normalizes the volume"],
      ["repair", "Fix surround sound that drops out or drifts", "Mixes it to clean stereo"],
      ["replace", "Replace it", "Put another audio file on a finished MP4"],
      ["remove", "Remove the sound", "Same video, no sound"],
      ["voice", "Give a voice an effect", "Android, radio, swarm and more"],
    ]);
  });
});

describe("docs/26 C: where the video is going", () => {
  it("Plays anywhere first, then Under a size limit, then YouTube (only when YouTube rejects the file)", () => {
    const s = wizardStep({ goal: "publish" }, contexts[0]);
    expect(s.kind === "question" && s.question.text).toBe("What is the video for?");
    expect(s.kind === "question" && s.question.answers.map((a) => [a.value, a.label])).toEqual([
      ["general", "Plays anywhere"],
      ["size", "Under a size limit"],
      ["youtube", "YouTube"],
    ]);
    expect(s.kind === "question" && s.question.answers[2].hint).toBe("Only if YouTube rejects your file or it's too big");
    expect(wizardStep({ goal: "publish", site: "general" }, contexts[0])).toMatchObject({ result: { options: { target: "general" }, suggestedName: "Plays anywhere" } });
  });
});

describe("docs/27 #3: the Recommended tag", () => {
  it("at most one answer per question is recommended, and no line says 'Recommended' in words", () => {
    let tagged = 0;
    for (const ctx of contexts) {
      const visit = (answers: Record<string, string>, depth: number) => {
        if (depth > 10) throw new Error("wizard did not finish");
        const s = wizardStep(answers, ctx);
        if (s.kind !== "question") return;
        const rec = s.question.answers.filter((a) => a.recommended);
        expect(rec.length, s.question.id).toBeLessThanOrEqual(1);
        tagged += rec.length;
        for (const a of s.question.answers) expect(a.hint ?? "", a.value).not.toMatch(/recommended/i);
        for (const a of s.question.answers) visit({ ...answers, [s.question.id]: a.value }, depth + 1);
      };
      visit({}, 0);
    }
    expect(tagged).toBeGreaterThan(0);
  });
  it("docs/34 C3: live action (and Not sure, which uses it) recommends Balanced, as Shrink itself does", () => {
    for (const content of ["video", "unsure"]) {
      const s = wizardStep({ goal: "shrink", content }, { gpus: ["nvenc"], probes: [] });
      expect(s.kind === "question" && s.question.answers.filter((a) => a.recommended).map((a) => a.value)).toEqual(["balanced"]);
      const reasons = (look: string) => {
        const r = wizardStep({ goal: "shrink", content, look }, { gpus: [], probes: [] });
        return r.kind === "result" ? r.result.reasons.join("|") : "";
      };
      expect(reasons("balanced")).toContain("cleaner, recommended");
      expect(reasons("smaller")).not.toContain("recommended");
    }
  });

  it("docs/35: 'Done fast' takes the same step the tool recommends, on every card, and says which", () => {
    for (const gpu of ["nvenc", "amf", "qsv"] as EncoderId[]) {
      for (const [content, step, word] of [["cartoon", "smaller", "at Smallest, recommended"], ["video", "balanced", "at Balanced, recommended"], ["unsure", "balanced", "at Balanced, recommended"]]) {
        const s = wizardStep({ goal: "shrink", content, look: "fast" }, { gpus: [gpu], probes: [] });
        if (s.kind !== "result") throw new Error();
        expect(s.result.options).toMatchObject({ encoder: gpu, quality: step });
        expect(resolveOptions(getRecipe("compress-hevc")!, { content: s.result.options.content, encoder: gpu }).quality).toBe(step);
        expect(s.result.reasons.join("|")).toContain(word);
      }
    }
  });

  it("Shrink: Smallest file is the recommended one, its line is 'Slow but small'", () => {
    const s = wizardStep({ goal: "shrink", content: "cartoon" }, { gpus: [], probes: [] });
    expect(s.kind === "question" && s.question.answers.find((a) => a.recommended)).toMatchObject({ value: "smaller", hint: "Slow but small" });
  });
});
