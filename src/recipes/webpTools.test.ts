import { describe, expect, it } from "vitest";
import { batFfmpegArgs, IN } from "../../test/batArgs";
import { DEFAULT_OUTPUT, plannedOutput } from "../shared/output";
import { parseProbe } from "../shared/probe";
import { resolveOptions } from "./options";
import type { OptionValues, Recipe } from "./types";
import { webpExtractFrames, webpLoopCount, webpRebuild } from "./webpTools";

const build = (r: Recipe, o: OptionValues = {}, probe: ReturnType<typeof parseProbe> | null = null, path = IN) =>
  r.build({ path }, resolveOptions(r, o), probe);
const anim = parseProbe({ streams: [{ codec_type: "video", codec_name: "webp_anim", width: 144, height: 144, r_frame_rate: "15/1" }] });

describe("WebP tools", () => {
  it("Extract frames = SPS_WebP_Extract_Frames.bat: frames folder + _animation_fps.txt from r_frame_rate", () => {
    const [job] = build(webpExtractFrames, {}, anim);
    expect(job.args).toEqual(batFfmpegArgs("SPS_WebP_Extract_Frames.bat").args);
    expect(job.output.folder).toBe("frame_%06d.png");
    expect(job.sideFiles).toEqual([{ name: "_animation_fps.txt", content: "15/1\r\n" }]);
    expect(plannedOutput("D:\\deck\\Fire.webp", job.output, { ...DEFAULT_OUTPUT, pattern: webpExtractFrames.defaultPattern! })).toBe("D:\\deck\\Fire_frames");
  });

  it("Rebuild = SPS_WebP_Rebuild_PlayOnce.bat, fps read from the folder's note (15 if missing)", () => {
    const folder = "D:\\deck\\Fire_frames";
    const [job] = build(webpRebuild, {}, null, folder);
    const bat = batFfmpegArgs("SPS_WebP_Rebuild_PlayOnce.bat").args.map((a) =>
      a.replace("!FPS!", job.fillFromFile!.placeholder).replace("%~f1\\frame_%%06d.png", `${folder}\\frame_%06d.png`),
    );
    expect(job.args).toEqual(bat);
    expect(job.fillFromFile).toEqual({ path: `${folder}\\_animation_fps.txt`, placeholder: "__FPS__", fallback: "15" });
    // Never the original's name: the BAT overwrote the WebP the frames came from.
    expect(plannedOutput(folder, job.output, { ...DEFAULT_OUTPUT, pattern: webpRebuild.defaultPattern! })).toBe("D:\\deck\\Fire_rebuilt.webp");
    const forever = build(webpRebuild, { loop: "forever" }, null, folder)[0].args;
    expect(forever[forever.indexOf("-loop") + 1]).toBe("0");
  });

  it("Loop count: both versions by default, into SPS_Loop_Outputs; still WebPs are skipped", () => {
    const jobs = build(webpLoopCount, {}, anim);
    expect(jobs.map((j) => [j.native?.count, j.output.subfolder])).toEqual([
      [0, "SPS_Loop_Outputs\\LoopForever"],
      [3, "SPS_Loop_Outputs\\Play3Times"],
    ]);
    // Nested folders keep their levels.
    expect(plannedOutput("D:\\deck\\Fire.webp", jobs[1].output, { ...DEFAULT_OUTPUT, pattern: webpLoopCount.defaultPattern! })).toBe(
      "D:\\deck\\SPS_Loop_Outputs\\Play3Times\\Fire.webp",
    );
    expect(build(webpLoopCount, { mode: "custom", plays: 5 }, anim).map((j) => j.native?.count)).toEqual([5]);
    const still = parseProbe({ streams: [{ codec_type: "video", codec_name: "webp" }] });
    expect(build(webpLoopCount, {}, still)[0].nothing).toBe("This WebP isn't animated, so it has no loop count to change.");
  });
});
