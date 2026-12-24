import { describe, expect, it } from "vitest";
import { RECIPES } from "../recipes";
import { resolveOptions } from "../recipes/options";
import type { OptionValues } from "../recipes/types";
import { DEFAULT_OUTPUT, plannedOutput } from "./output";
import { parseProbe } from "./probe";
import { NO_FILE, sameFolderText } from "./saveTo";

const probe = (codec: string) =>
  parseProbe({ format: { duration: "4" }, streams: [{ codec_type: "video", codec_name: codec, width: 640, height: 480, r_frame_rate: "30/1", nb_frames: "120" }, { codec_type: "audio", codec_name: "aac", channels: 2, tags: { language: "eng" } }, { codec_type: "subtitle", codec_name: "subrip" }] });
const outsOf = (id: string, path: string, options: OptionValues = {}, root?: string) => {
  const r = RECIPES.find((x) => x.id === id)!;
  return r.build({ path, second: "D:\\v\\a.mp3", root }, resolveOptions(r, options), probe(id.startsWith("webp") ? "webp" : "h264")).map((s) => ({ path, ...s.output }));
};
const none = (id: string, options: OptionValues = {}) => {
  const r = RECIPES.find((x) => x.id === id)!;
  const path = `C:\\${NO_FILE}${r.folderInputs ? "" : ".mkv"}`;
  return sameFolderText(r.build({ path }, resolveOptions(r, options), null).map((s) => ({ path, ...s.output })));
};

const OWN: Record<string, string> = {
  "publish-upload": "Upload_Ready",
  "audio-normalize": "Normalized",
  "audio-voice-effects": "Voice Effects",
  "webp-loop-count": "SPS_Loop_Outputs",
  "image-to-jpeg": "JPG_Output",
  "convert-images": "Converted_Images",
};
const PER_FILE = ["deck-slice-keys", "sprite-slice", "icon-previews"];

describe("Save to says where (docs/29 #2)", () => {
  it("every tool: the folder said is the folder used", () => {
    for (const r of RECIPES) {
      const text = none(r.id);
      if (OWN[r.id]) expect(text, r.id).toBe(`${OWN[r.id]} folder beside your files`);
      else if (PER_FILE.includes(r.id)) expect(text, r.id).toBe("A new folder for each file, beside it");
      else if (r.id === "frame-stitch") expect(text).toBe("Output folder inside each folder you added");
      else expect(text, r.id).toBe("Same folder as your files");
    }
  });

  it("the real paths are in the folder said", () => {
    for (const [id, folder] of Object.entries(OWN)) {
      const outs = outsOf(id, "D:\\v\\clip.mp4");
      for (const o of outs) if (o.subfolder) expect(plannedOutput(o.path, o, DEFAULT_OUTPUT).startsWith(`D:\\v\\${folder}\\`), id).toBe(true);
    }
  });

  it("follows the settings, and a file's own folder is named once it is added", () => {
    expect(none("publish-upload", { target: "youtube" })).toBe("YouTube_Ready folder beside your files");
    expect(none("publish-upload", { target: "size" })).toBe("Under_20MB folder beside your files");
    const a = outsOf("deck-slice-keys", "D:\\v\\Intro.mp4");
    const b = outsOf("deck-slice-keys", "D:\\v\\Outro.mp4");
    expect(sameFolderText(a)).toBe("Intro_15Key_Keys folder beside your files");
    expect(sameFolderText([...a, ...b])).toBe("A new folder for each file, beside it");
  });

  it("Convert images with a whole folder added: the folder is inside it", () => {
    const at = (path: string, root?: string) => outsOf("convert-images", path, {}, root);
    expect(sameFolderText(at("D:\\icons\\set A\\star.png", "D:\\icons"))).toBe("Converted_Images in the folder you added");
    expect(sameFolderText([...at("D:\\icons\\a.png", "D:\\icons"), ...at("E:\\more\\b.png", "E:\\more")])).toBe("Converted_Images in each folder you added");
    expect(sameFolderText(at("D:\\v\\a.png"))).toBe("Converted_Images folder beside your files");
  });
});
