// The Name for Kodi page's wording and small decisions (docs/mockups/kodi_v2.html).

import { describe, expect, it } from "vitest";
import type { PreviewRow } from "./matcher";
import {
  DESTINATION_BUTTON,
  DVD_ORDER_NOTE,
  ORDER_BUTTON,
  DVD_REMINDER,
  DVD_STRIP,
  showDvdReminder,
  kodiSourceFolder,
  attentionFirst,
  countLine,
  doneHeadline,
  notMovedList,
  canSelect,
  defaultSelection,
  episodeLabel,
  footerSummary,
  layoutExample,
  maskKey,
  noticeFor,
  onlineStatusText,
  renameButtonLabel,
  spaceCheckKey,
  rowNote,
  showMeta,
  statusBadge,
  type OrderSummary,
} from "./screen";
import { NAMING_PRESETS, PLACEHOLDER_HELP, checkTemplate, describeTemplate, presetOf, upgradeTemplate } from "./template";

const row = (source: string, status: PreviewRow["status"], extra: Partial<PreviewRow> = {}): PreviewRow => ({
  source,
  target: status === "no-match" || status === "movie" ? undefined : `D:\\TV\\${source}.new.mkv`,
  status,
  include: status === "ready",
  reasons: [],
  info: [],
  matchedBy: "season-episode",
  episodes: [],
  sidecars: [],
  operation: "move",
  ...extra,
});

describe("status badges and selection", () => {
  it("uses the mockup's badges with symbols", () => {
    expect(statusBadge({ status: "ready" })).toEqual({ kind: "ok", text: "✓ Ready" });
    expect(statusBadge({ status: "unsure" })).toEqual({ kind: "warn", text: "! Check" });
    expect(statusBadge({ status: "no-match" })).toEqual({ kind: "warn", text: "! Check" });
    expect(statusBadge({ status: "movie" })).toEqual({ kind: "mut", text: "– Skipped" });
    expect(statusBadge({ status: "unchanged" })).toEqual({ kind: "mut", text: "– Skipped" });
    expect(statusBadge({ status: "blocked" })).toEqual({ kind: "bad", text: "✕ Blocked" });
  });

  it("selected and ready are separate: unsure rows are never selected by default, but can be ticked", () => {
    const rows = [row("a", "ready"), row("b", "unsure", { include: true }), row("c", "no-match"), row("d", "movie"), row("e", "blocked")];
    expect([...defaultSelection(rows)]).toEqual(["a"]);
    expect(rows.map(canSelect)).toEqual([true, true, false, false, false]);
  });

  it("footer counts what is selected, as in the mockup", () => {
    const rows = [...Array.from({ length: 25 }, (_, i) => row(`ep${i}`, "ready")), row("x", "no-match"), row("m", "movie")];
    const sum = footerSummary(rows, defaultSelection(rows));
    expect(`${sum.selected} selected · ${sum.rest.join(" · ")}`).toBe("25 selected · 1 needs a choice (not included) · 1 movie skipped");
    // Two files are left out (owner, 2026-11-24): the button says so.
    expect(renameButtonLabel(sum.selected, rows, defaultSelection(rows))).toBe("Rename 25 of 27 files");
  });

  it("an unsure row the user ticks is counted as selected, not as waiting", () => {
    const rows = [row("a", "ready"), row("b", "unsure")];
    const sum = footerSummary(rows, new Set(["a", "b"]));
    expect(sum).toEqual({ selected: 2, rest: [] });
  });

  it("a job where every file is copied says Copy", () => {
    const rows = [row("a", "ready", { operation: "copy" })];
    expect(renameButtonLabel(1, rows, new Set(["a"]))).toBe("Copy 1 file");
  });
});

describe("row notes", () => {
  it("turns the conversion into the mockup's short line", () => {
    const r = row("a", "ready", { conversion: "Episode 1 → S01E13 Asteroid Blues (DVD order converted)" });
    expect(rowNote(r, true)).toEqual({ text: "DVD order converted (Episode 1 → S01E13)", tone: "accent" });
  });
  it("says the number is the same on both sites when Kodi order changed nothing", () => {
    expect(rowNote(row("a", "ready"), true)).toEqual({ text: "Same number on both sites", tone: "muted" });
    expect(rowNote(row("a", "ready"), false)).toBeUndefined();
  });
  it("shows the reasons on rows that need a choice", () => {
    expect(rowNote(row("a", "no-match", { reasons: ["No episode number found"] }), true)).toEqual({ text: "No episode number found", tone: "warn" });
  });
});

describe("notice strip", () => {
  const question = {
    show: "Cowboy Bebop",
    heading: "Cowboy Bebop is numbered in two different orders",
    choices: [
      { id: "kodi" as const, label: "Broadcast order (recommended)", detail: "Most releases are numbered in DVD order; media players look shows up in broadcast order (TMDB). Renumber so the right episodes show.", recommended: true },
      { id: "dvd" as const, label: "DVD order", detail: "Keep the DVD numbers. Your media player then needs one setting: episode order → DVD.", recommended: false },
    ],
    evidence: [],
  };
  const base: OrderSummary = { notes: [], moved: 0, compared: true, source: "tmdb" };

  it("orange with the question while the order is undecided", () => {
    const n = noticeFor({ ...base, question, moved: 18 }, undefined);
    expect(n.tone).toBe("decide");
    expect(n.bold).toBe("Episode numbering differs.");
    expect(n.text).toMatch(/^Most releases are numbered in DVD order; media players look shows up in broadcast order \(TMDB\)/);
  });
  it("quiet green once answered, with Change", () => {
    expect(noticeFor({ ...base, question, moved: 18 }, "kodi")).toMatchObject({ tone: "ok", canChange: true, text: "Using broadcast order: 18 episodes renumbered to match TMDB." });
    expect(noticeFor({ ...base, question, moved: 18 }, "dvd")).toMatchObject({ tone: "ok", canChange: true });
  });
  it("nothing to say when the numbers agree (silent; the strip keeps its place)", () => {
    expect(noticeFor(base, undefined)).toEqual({ tone: "silent", text: "" });
  });
  it("is always present, even before a show is picked", () => {
    expect(noticeFor(undefined, undefined).tone).toBe("info");
    expect(noticeFor({ ...base, source: "tvmaze", compared: false }, undefined).tone).toBe("info");
  });
});

describe("naming presets", () => {
  it("every preset with season folders writes Season 01 (two digits)", () => {
    expect(NAMING_PRESETS.filter((p) => p.template.includes("Season")).every((p) => p.template.includes("Season {s.pad(2)}"))).toBe(true);
  });
  it("a template saved before Season 01 reads as today's preset; the user's own stays", () => {
    expect(upgradeTemplate("{n} ({y})/Season {s}/{n} - S{s.pad(2)}E{e.pad(2)} - {t}")).toBe(NAMING_PRESETS[0].template);
    expect(upgradeTemplate(undefined)).toBe(NAMING_PRESETS[0].template);
    expect(upgradeTemplate("{n}/{n} {s}x{e}")).toBe("{n}/{n} {s}x{e}");
    expect(presetOf("{n}/{n} {s}x{e}")).toBeUndefined();
    expect(presetOf(NAMING_PRESETS[2].template)?.id).toBe("compact");
    // Removed presets stay as the user had them ("Write your own"); they are not swapped for a new one.
    expect(upgradeTemplate("{n} ({y})/Season {s}/{n} S{s.pad(2)}E{e.pad(2)}")).toBe("{n} ({y})/Season {s}/{n} S{s.pad(2)}E{e.pad(2)}");
    expect(presetOf("{n} ({y})/{n} - S{s.pad(2)}E{e.pad(2)} - {t}")).toBeUndefined();
  });
  it("describes layouts in words for the dropdown", () => {
    expect(describeTemplate(NAMING_PRESETS[0].template)).toBe("Show (Year) / Season 01 / Show - S01E01 - Title");
    expect(describeTemplate(NAMING_PRESETS[1].template)).toBe("Show (Year) / Season 01 / Show (Year) - S01E01 - Title");
    expect(describeTemplate(NAMING_PRESETS[2].template)).toBe("Show (Year) / Season 01 / Show S01E01 Title");
  });
  it("every preset has a show folder, Season 01 and the episode title", () => {
    for (const p of NAMING_PRESETS) {
      expect(p.template).toMatch(/^\{n\} \(\{y\}\)\/Season \{s\.pad\(2\)\}\//);
      expect(p.template).toMatch(/\{t\}$/);
    }
    expect(NAMING_PRESETS[0].recommended).toBe(true);
  });
  it("the help lists placeholders that the layout checker accepts", () => {
    for (const h of PLACEHOLDER_HELP.filter((x) => x.token !== "/")) expect(checkTemplate(`{n}/{n} ${h.token} {e}`)).toEqual([]);
  });
});

describe("small texts", () => {
  it("masks a key, keeping the last four characters", () => {
    expect(maskKey("0123456789abcdef0123456789ab3f2a")).toBe("••••••••••••3f2a");
    expect(maskKey("")).toBe("");
    expect(maskKey("  ")).toBe("");
  });
  it("top-right corner on Library pages", () => {
    expect(onlineStatusText(true)).toBe("TMDB connected");
    expect(onlineStatusText(false)).toBe("Using TVmaze (no TMDB key)");
  });
  it("destination buttons use the mockup's wording", () => {
    expect(Object.values(DESTINATION_BUTTON)).toEqual(["Organize here", "Choose folder…", "Rename only"]);
  });
  it("episode menu and show line", () => {
    expect(episodeLabel({ season: 1, episode: 8, title: "Jupiter Jazz (1)" })).toBe("S01E08 Jupiter Jazz (1)");
    const eps = [...Array.from({ length: 26 }, (_, i) => ({ season: 1, special: false })), { season: 0, special: true }];
    expect(showMeta({ network: "TV Tokyo", country: "JP", source: "tmdb" }, eps)).toBe("TV Tokyo · JP · 1 season · 26 episodes · from TMDB");
  });
});

describe("Write your own: live example", () => {
  const show = { name: "Cowboy Bebop", year: 1998, source: "tmdb" as const };
  const row = { source: "R:\\X\\[YakuboEncodes] Cowboy Bebop - 01 [BD].mkv", episodes: [{ season: 1, episode: 13, title: "Asteroid Blues", absolute: 13 }] };
  it("uses the first file of the preview", () => {
    expect(layoutExample(NAMING_PRESETS[1].template, show, row)).toEqual({ ok: true, text: "Cowboy Bebop (1998)\\Season 01\\Cowboy Bebop (1998) - S01E13 - Asteroid Blues.mkv" });
    expect(layoutExample("{n}/{n} {a.pad(3)} {t}", show, row).text).toBe("Cowboy Bebop\\Cowboy Bebop 013 Asteroid Blues.mkv");
  });
  it("says what is wrong instead of an example", () => {
    expect(layoutExample("{n}/{n} {x}", show, row)).toMatchObject({ ok: false, text: '"{x}" is not a placeholder we know.' });
  });
});

describe("fail-safes: count line, button, rows needing a look first (owner, 2026-11-24)", () => {
  const dragonBall = () => [
    ...Array.from({ length: 148 }, (_, i) => row(`ep${i}`, "ready")),
    row("e22", "unsure", { reasons: ['"Yamcha vs. Jackie Chun" is called "Quarterfinals Begin" on TMDB; lined up by air date only'] }),
    row("e51", "no-match", { reasons: ["couldn't be found in TMDB's list"] }),
    row("e85", "unsure"),
    row("e97", "unsure"),
    row("e134", "unsure"),
  ];

  it("all ready: green, 0 need a look, plain button", () => {
    const rows = Array.from({ length: 153 }, (_, i) => row(`ep${i}`, "ready"));
    const sel = defaultSelection(rows);
    expect(countLine(rows, sel)).toMatchObject({ text: "153 videos found · 153 ready · 0 need a look", warn: false });
    expect(renameButtonLabel(153, rows, sel)).toBe("Rename 153 files");
  });

  it("five left out: orange, and the button says 148 of 153", () => {
    const rows = dragonBall();
    const sel = defaultSelection(rows);
    expect(countLine(rows, sel)).toMatchObject({ text: "153 videos found · 148 ready · 5 need a look", warn: true, needLook: 5 });
    expect(renameButtonLabel(148, rows, sel)).toBe("Rename 148 of 153 files");
  });

  it("a ready row the user unticks needs a look too; files already named don't", () => {
    const rows = [row("a", "ready"), row("b", "ready"), row("c", "unchanged")];
    expect(countLine(rows, new Set(["a"])).text).toBe("3 videos found · 1 ready · 1 needs a look · 1 already named");
    expect(countLine(rows, new Set(["a", "b"])).warn).toBe(false);
  });

  it("ready never exceeds found (owner once saw '115 videos found · 153 ready')", () => {
    const statuses: PreviewRow["status"][] = ["ready", "unsure", "no-match", "blocked", "movie", "unchanged"];
    const rows = Array.from({ length: 115 }, (_, i) => row(`ep${i}`, statuses[i % statuses.length]));
    // Every file ticked, plus 38 paths that are not in this preview (an older selection), plus a duplicate row.
    const sel = new Set([...rows.map((r) => r.source), ...Array.from({ length: 38 }, (_, i) => `old${i}`)]);
    const withDup = [...rows, row("ep0", "ready"), row("EP1", "unsure")];
    for (const list of [rows, withDup]) {
      const c = countLine(list, sel);
      expect(c.found).toBe(115);
      expect(c.ready).toBeLessThanOrEqual(c.found);
      expect(c.ready + c.needLook + c.named).toBeLessThanOrEqual(c.found);
    }
  });

  it("rows needing attention come first, otherwise in file order", () => {
    const rows = [row("a", "ready"), row("b", "unsure"), row("c", "unchanged"), row("d", "movie"), row("e", "no-match"), row("f", "blocked")];
    expect(attentionFirst(rows).map((r) => r.source)).toEqual(["b", "e", "f", "d", "a", "c"]);
  });
});

describe("Done step: files that were not moved, with the reason (owner, 2026-11-24)", () => {
  it("lists every left-out row with its reason; headline '148 renamed · 5 files were not moved'", () => {
    const rows = [
      ...Array.from({ length: 148 }, (_, i) => row(`ep${i}`, "ready")),
      row("e22", "unsure", { reasons: ["lined up by air date only"] }),
      row("e51", "no-match", { reasons: ["couldn't be found in TMDB's list"] }),
      row("m", "movie"),
      row("u", "ready"),
      row("n", "unchanged"),
    ];
    const sel = new Set(Array.from({ length: 148 }, (_, i) => `ep${i}`));
    const result = { renamed: [...sel].map((from) => ({ from, to: "x", video: true })), copied: [], skipped: [] };
    const left = notMovedList(rows, sel, result);
    expect(left.map((l) => [l.from, l.reason])).toEqual([
      ["e22", "lined up by air date only"],
      ["e51", "couldn't be found in TMDB's list"],
      ["m", "Looks like a movie: left as it is"],
      ["u", "Not ticked"],
    ]);
    expect(doneHeadline(result, left)).toBe("148 renamed · 4 files were not moved");
  });

  it("a ticked file the job skipped or the disk check caught is listed with that reason; subtitles are listed but not counted", () => {
    const rows = [row("a", "ready"), row("b", "ready")];
    const result = {
      renamed: [{ from: "a", to: "x", video: true }, { from: "a.srt", to: "x.srt", video: false }],
      copied: [],
      skipped: [{ from: "b", reason: "Checked after the job: the new file is not there" }, { from: "b.srt", reason: "A file with the new name already exists" }],
    };
    const left = notMovedList(rows, new Set(["a", "b"]), result);
    expect(left).toEqual([
      { from: "b", reason: "Checked after the job: the new file is not there", video: true },
      { from: "b.srt", reason: "A file with the new name already exists", video: false },
    ]);
    // "1 renamed" (the subtitle that went with it isn't counted as a file renamed).
    expect(doneHeadline(result, left)).toBe("1 renamed · 1 file was not moved");
  });

  it("nothing left out: just the count", () => {
    expect(doneHeadline({ renamed: [{ video: true }, { video: true }], copied: [] }, [])).toBe("2 renamed");
  });
});

describe("DVD order: strip and Done-screen reminder (owner, 2026-11-24, sixth round)", () => {
  it("strip: key facts on one line, the explanation behind the info icon", () => {
    expect(DVD_ORDER_NOTE).toBe("DVD order · Numbers from TVmaze · In Kodi: episode order → DVD");
    expect(DVD_STRIP.tipTitle).toBe("Why DVD order?");
    expect(DVD_STRIP.tip).toBe(
      "These files use DVD episode numbers. Kodi uses broadcast order unless you change it, so set this folder's episode order to DVD in Kodi. Jellyfin: Edit metadata → Display order → DVD.",
    );
    expect(ORDER_BUTTON).toEqual({ kodi: "Broadcast order (recommended)", dvd: "DVD order" });
  });

  it("Done screen: a light reminder with the owner's verified Kodi steps; never says 'One step'", () => {
    expect(DVD_REMINDER.heading).toBe("One last thing for Kodi");
    expect(DVD_REMINDER.line).toBe("Set this folder's episode order to DVD so Kodi matches the right episodes.");
    expect(DVD_REMINDER.more).toBe("Show me how ▸");
    expect(DVD_REMINDER.folder("R:\\TV")).toBe("Your shows folder: R:\\TV");
    expect(DVD_REMINDER.steps).toEqual([
      "In Kodi, add that folder as a video source with content TV shows.",
      "Information provider: TVmaze. Open its Settings → Preferred episode order → DVD.",
      "Leave 'Selected folder contains a single TV show' unticked. Set this on that folder only, not on the show folders inside it.",
    ]);
    expect(DVD_REMINDER.jellyfin).toBe("Jellyfin: on the show, Edit metadata → Display order → DVD.");
    expect(DVD_REMINDER.dismiss).toBe("Don't show this reminder again");
    expect(JSON.stringify(DVD_REMINDER)).not.toMatch(/one step/i);
  });

  it("shown only for DVD order, never for broadcast order, never once dismissed", () => {
    expect(showDvdReminder("dvd", undefined)).toBe(true);
    expect(showDvdReminder("dvd", false)).toBe(true);
    expect(showDvdReminder("dvd", true)).toBe(false);
    expect(showDvdReminder("kodi", undefined)).toBe(false);
    expect(showDvdReminder(undefined, undefined)).toBe(false);
  });

  it("the shows folder is the one holding the show folder, never the show folder itself", () => {
    expect(kodiSourceFolder("D:\\TV\\Dragon Ball (1986)\\Season 01\\Dragon Ball - S01E01 - x.mp4")).toBe("D:\\TV");
    expect(kodiSourceFolder("D:\\TV\\Dragon Ball (1986) [tmdbid-12609]\\Specials\\x.mp4")).toBe("D:\\TV");
    expect(kodiSourceFolder("D:\\TV\\Cowboy Bebop (1998)\\Cowboy Bebop - S01E01 - x.mkv")).toBe("D:\\TV");
  });
});

import { dropPicksOnOrderChange } from "./screen";
describe("dropPicksOnOrderChange (R5)", () => {
  const group = { choice: undefined as string | undefined, picked: { "a.mkv": { season: 1, episode: 13 } }, ticks: { "a.mkv": true, "b.mkv": true } };
  it("answering or changing the order drops the picks and their ticks, keeps other ticks", () => {
    expect(dropPicksOnOrderChange(group, "dvd")).toEqual({ choice: "dvd", picked: {}, ticks: { "b.mkv": true } });
    expect(dropPicksOnOrderChange({ ...group, choice: "dvd" }, "kodi").picked).toEqual({});
  });
  it("the same answer again changes nothing", () => {
    expect(dropPicksOnOrderChange({ ...group, choice: "dvd" }, "dvd")).toEqual({ choice: "dvd", picked: group.picked, ticks: group.ticks });
  });
});

describe("spaceCheckKey (R6: the free-space check re-runs when the destination drive changes)", () => {
  const row = (source: string, target: string, operation: "move" | "copy" = "copy"): PreviewRow =>
    ({ source, target, operation, status: "ready", include: true, reasons: [], info: [], matchedBy: "season-episode", episodes: [], sidecars: [] }) as PreviewRow;
  const ticked = new Set(["D:/a.mkv"]);
  it("changes when the same ticked file is copied to another drive", () => {
    const e = spaceCheckKey([row("D:/a.mkv", "E:/TV/a.mkv")], ticked);
    const f = spaceCheckKey([row("D:/a.mkv", "F:/TV/a.mkv")], ticked);
    expect(e).not.toBe(f);
  });
  it("stays the same when only the folder on the same drive changes", () => {
    expect(spaceCheckKey([row("D:/a.mkv", "E:/TV/a.mkv")], ticked)).toBe(spaceCheckKey([row("D:/a.mkv", "E:/Shows/a.mkv")], ticked));
  });
  it("ignores moves and unticked rows", () => {
    expect(spaceCheckKey([row("D:/a.mkv", "D:/TV/a.mkv", "move")], ticked)).toBe("");
    expect(spaceCheckKey([row("D:/b.mkv", "E:/TV/b.mkv")], ticked)).toBe("");
  });
});

describe("F4: where a group's files come from", () => {
  it("names the shared folder", async () => {
    const { groupSource } = await import("./screen");
    expect(groupSource(["D:\\Rips\\Dexter S1\\a.mkv", "D:\\Rips\\Dexter S1\\b.mkv"])).toBe("Dexter S1");
  });
  it("files in different season folders: the folder they share", async () => {
    const { groupSource } = await import("./screen");
    expect(groupSource(["D:\\Rips\\Dexter\\Season 1\\a.mkv", "D:\\Rips\\Dexter\\Season 2\\b.mkv"])).toBe("Dexter");
  });
  it("a single file shows its own name", async () => {
    const { groupSource } = await import("./screen");
    expect(groupSource(["D:\\Rips\\x\\Dexter.S01E01.mkv"])).toBe("Dexter.S01E01.mkv");
  });
  it("no shared folder (other drives): the first file's name; works with / too", async () => {
    const { groupSource } = await import("./screen");
    expect(groupSource(["D:\\a\\one.mkv", "E:\\b\\two.mkv"])).toBe("one.mkv");
    expect(groupSource(["/m/Show/a.mkv", "/m/Show/b.mkv"])).toBe("Show");
    expect(groupSource([])).toBe("");
  });
  it("a drive root is shown as the drive", async () => {
    const { groupSource } = await import("./screen");
    expect(groupSource(["D:\\a.mkv", "D:\\b.mkv"])).toBe("D:\\");
  });
});
