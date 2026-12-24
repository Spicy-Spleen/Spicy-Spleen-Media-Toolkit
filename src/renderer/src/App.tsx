import type { RowChange } from "../../shared/commandRows";
import { useCallback, useEffect, useMemo, useState } from "react";
import { setPcLimits } from "../../recipes/pcLimits";
import type { EncoderId, OptionValues } from "../../recipes/types";
import type { FfmpegStatus, GpuEncoder, HardwareStatus } from "../../shared/ipc";
import type { QueueState } from "../../shared/queue";
import logo from "../../../assets/mascot_96.png";
import { Icon } from "./components/Icon";
import { cardSummary } from "../../shared/graphicsCard";
import { FfmpegContext, type FfmpegInUse } from "./ffmpegContext";
import { SettingsScreen } from "./screens/SettingsScreen";
import { SetupScreen } from "./screens/SetupScreen";
import { AboutScreen } from "./screens/AboutScreen";
import { MyToolsScreen, type ToolSeed } from "./screens/MyToolsScreen";
import { audioExtract, audioNormalize, audioRepair, audioReplace, audioRemove } from "../../recipes/audioTools";
import { compressHevc } from "../../recipes/compressHevc";
import { publishUpload } from "../../recipes/publishUpload";
import { changeContainer } from "../../recipes/changeContainer";
import { subtitlesExtract } from "../../recipes/subtitlesExtract";
import { subtitlesAdd } from "../../recipes/subtitlesAdd";
import { deckButton, deckScreensaver, deckSliceKeys, deckStencil } from "../../recipes/streamDeck";
import { webpExtractFrames, webpLoopCount, webpRebuild } from "../../recipes/webpTools";
import { alphaProres, stingerAddAudio, stingerSound, transparentWebm } from "../../recipes/transparent";
import { chosenEffects, voiceEffectCommand, voiceEffects } from "../../recipes/voiceEffects";
import { frameSlice, frameStitch, iconPreviews, imageToJpeg, spriteSlice } from "../../recipes/frames";
import { convertImages } from "../../recipes/convertImages";
import type { Recipe } from "../../recipes/types";
import { InspectScreen } from "./screens/InspectScreen";
import { getRecipe } from "../../recipes";
import { SectionScreen, type BackLink, type SectionTool } from "./screens/SectionScreen";
import { deckProfile } from "../../recipes/deckProfiles";
import { ToolScreen } from "./screens/ToolScreen";
import { StartScreen, type StartHandoff } from "./screens/StartScreen";
import type { Handoff } from "./handoff";
import { NameForKodiScreen } from "./screens/NameForKodiScreen";
import { ClipCutterScreen } from "./screens/ClipCutterScreen";
import { MEDIA_ORGANIZER_HINT, MEDIA_ORGANIZER_NAME, onlineStatusText } from "../../shared/kodiNaming/screen";

type SectionId = "start" | "shrink" | "publish" | "streamdeck" | "transparent" | "audio" | "inspect" | "utilities" | "settings" | "about" | "setup" | "mytools" | "kodi" | "clips";

/** LIBRARY sections (Media Organizer, internally "kodi"): darker page tint and the online status in the corner. */
const LIBRARY_SECTIONS: SectionId[] = ["kodi"];


// Sidebar sections from the TARGET mockup. Others light up as their milestones land.
const SECTIONS: { id: SectionId; label: string; icon: string; ready: boolean; milestone?: number }[] = [
  { id: "start", label: "Start", icon: "home", ready: true },
  { id: "shrink", label: "Shrink", icon: "shrink", ready: true },
  { id: "publish", label: "Prepare for Upload", icon: "publish", ready: true },
  { id: "clips", label: "Clip Cutter", icon: "scissors", ready: true },
  { id: "streamdeck", label: "Stream Deck", icon: "grid", ready: true },
  { id: "transparent", label: "Overlays & Stingers", icon: "checker", ready: true },
  { id: "audio", label: "Audio", icon: "audio", ready: true },
  { id: "inspect", label: "Inspect", icon: "search", ready: true },
  { id: "utilities", label: "Utilities", icon: "wrench", ready: true },
  { id: "mytools", label: "Command Builder", icon: "star", ready: true },
];

/** The sidebar section that holds a tool. */
const sectionOf = (r: Recipe) =>
  ({ compress: "shrink", publish: "publish", streamdeck: "streamdeck", transparent: "transparent", audio: "audio", utilities: "utilities", custom: "utilities" })[r.section] as StartHandoff["section"];

const EMPTY_QUEUE: QueueState = { jobs: [], running: false, pauseRequested: false, paused: false };

export function App() {
  // The app opens on Start (the wizard); a missing FFmpeg sends people to Settings instead.
  const [section, setSection] = useState<SectionId>("start");
  /** Files and settings sent from Start to a tool, and which tab to show. */
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [tabRequest, setTabRequest] = useState<{ id: string; n: number; back?: string } | null>(null);

  const openTool = (h: StartHandoff) => {
    const n = Date.now();
    setHandoff({ n, recipeId: h.recipeId, options: h.options, reasons: h.reasons, files: h.files, title: h.title, presetName: h.presetName, changes: h.changes });
    setTabRequest({ id: h.recipeId, n, back: h.back });
    setSection(h.section);
  };
  /** "I'm not sure, tell me about this file" now opens Inspect (File info's bigger brother). */
  const openFileInfo = (path: string | null) => {
    if (path) setInspectOpen({ path, n: Date.now() });
    setSection("inspect");
  };
  const [inspectOpen, setInspectOpen] = useState<{ path: string; n: number } | null>(null);
  /** A suggested tool from Inspect: open it with the inspected file. */
  const openToolWithFile = (recipeId: string, file: string, reason: string) => {
    const r = getRecipe(recipeId);
    if (!r) return;
    openTool({ recipeId, section: sectionOf(r), options: {}, reasons: [reason], title: "Suggested by Inspect", files: [file] });
  };
  const [status, setStatus] = useState<FfmpegStatus | null>(null);
  /** Show command → "Save as my tool": opens the My Tools editor with that command. */
  const [toolSeed, setToolSeed] = useState<ToolSeed | null>(null);
  const saveAsTool = (from: string) => (command: string, ext?: string) => {
    setToolSeed({ command, from, ext, n: Date.now() });
    setSection("mytools");
  };
  /** The My Tools sidebar item flashes orange for a moment after the wizard saves a preset there. */
  const [flashMyTools, setFlashMyTools] = useState(0);
  useEffect(() => {
    if (!flashMyTools) return;
    const t = setTimeout(() => setFlashMyTools(0), 1100);
    return () => clearTimeout(t);
  }, [flashMyTools]);
  /** A preset card in My Tools: open its tool with the preset's settings. */
  const openPreset = (recipeId: string, name: string, options: OptionValues, changes?: RowChange[]) => {
    const r = getRecipe(recipeId);
    if (!r) return;
    openTool({ recipeId, section: sectionOf(r), options, reasons: [`Saved preset "${name}"`], title: `Preset: ${name}`, files: [], presetName: name, changes });
  };
  const [queue, setQueue] = useState<QueueState>(EMPTY_QUEUE);
  /** Name for Kodi: files sent from Shrink, and whether a TMDB key is saved. */
  const [kodiIncoming, setKodiIncoming] = useState<{ paths: string[]; n: number } | null>(null);
  const [hasTmdbKey, setHasTmdbKey] = useState(false);
  /** "Your settings file couldn't be read…": shown once when a broken settings.json was kept aside. */
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  useEffect(() => {
    const take = () => void window.spicy.settingsNotice().then((t) => t && setSettingsNotice(t));
    take();
    return window.spicy.onSettingsNotice(take);
  }, []);
  useEffect(() => {
    void window.spicy.tmdbKeyStatus().then((s) => setHasTmdbKey(s.hasKey));
    return window.spicy.onTmdbKeyChanged((s) => setHasTmdbKey(s.hasKey));
  }, []);
  const sendToKodi = (paths: string[]) => {
    if (paths.length) setKodiIncoming({ paths, n: Date.now() });
    setSection("kodi");
  };
  /** Start's "Cut the best parts from my clips": Clip Cutter, opening the folder of the files dropped on Start. */
  const [clipsIncoming, setClipsIncoming] = useState<{ folder: string; n: number } | null>(null);
  const openClips = (folder: string | null) => {
    if (folder) setClipsIncoming({ folder, n: Date.now() });
    setSection("clips");
  };
  /** Shrink / Prepare for Upload "Change file type" link (docs/26 B): the tab only; its own last settings stay. */
  const openChangeFileType = () => {
    setTabRequest({ id: changeContainer.id, n: Date.now() });
    setSection("utilities");
  };
  const library = LIBRARY_SECTIONS.includes(section);
  /** Which sidebar heading lights up blue: the section the current page belongs to (none on Settings/About). */
  const navArea = library ? "library" : SECTIONS.some((s) => s.id === section) ? "tools" : null;

  const [hardware, keepHardware] = useState<HardwareStatus | null | "testing">("testing");
  // Before the screens draw again, so Show command and the previews say what this PC really runs (docs/34 C2).
  const setHardware = useCallback((h: HardwareStatus | null | "testing") => {
    if (h !== "testing") setPcLimits(h);
    keepHardware(h);
  }, []);

  // Run (or load the cached) GPU test whenever a working FFmpeg is found.
  useEffect(() => {
    if (status?.ok !== true) {
      setHardware(status === null ? "testing" : null);
      return;
    }
    setHardware("testing");
    void window.spicy.hardwareStatus().then(setHardware);
  }, [status]);

  const gpus: EncoderId[] | null =
    hardware === "testing"
      ? null
      : hardware
        ? (Object.entries(hardware.encoders) as [GpuEncoder, { ok: boolean }][]).filter(([, r]) => r.ok).map(([id]) => id)
        : [];

  useEffect(() => {
    void window.spicy.ffmpegStatus().then((s) => {
      setStatus(s);
      if (!s.ok) setSection("setup");
    });
    void window.spicy.queueState().then(setQueue);
    return window.spicy.onQueueUpdate(setQueue);
  }, []);

  const ffmpegReady = status?.ok === true;
  const ffmpegInUse = useMemo<FfmpegInUse>(
    () => ({
      key: status?.ok ? `${status.ffmpegPath}|${status.version}` : "",
      gpuWhy: hardware === "testing" ? null : hardware ? cardSummary(hardware).short : "FFmpeg isn't set up",
      openSettings: () => setSection("settings"),
    }),
    [status, hardware],
  );

  type Secondary = Parameters<typeof ToolScreen>[0]["secondaryAction"];
  const toolScreen = (r: Recipe, icon: string, secondary?: Secondary, back?: BackLink) => (
    <ToolScreen recipe={r} title={(r.shortName ?? r.name).toUpperCase()} subtitle={r.name} icon={icon} ffmpegReady={ffmpegReady} queue={queue} gpus={gpus} handoff={handoff} onSaveAsTool={saveAsTool(r.shortName ?? r.name)} inSection secondaryAction={secondary} back={back} />
  );
  /** docs/27 #5: one tab per tool. `page`: not a tab, opened by a button (Make a stencil), with "← Back". */
  const toolTab = (r: Recipe, icon: string, extra: Partial<Omit<SectionTool, "render">> & { secondary?: Secondary } = {}): SectionTool => {
    const { secondary, ...rest } = extra;
    return { id: r.id, label: r.shortName ?? r.name, hidden: r.hidden, render: (back) => toolScreen(r, icon, secondary, back), ...rest };
  };
  /** Make a stencil (docs/25 step 1): opens the Stream Deck stencil page with this layout chosen. */
  const openStencil = (profile: string, reason: string, back?: string) =>
    openTool({ recipeId: deckStencil.id, section: "streamdeck", options: { profile, style: "mask" }, reasons: [reason], title: "Make a stencil", files: [], back });
  const stencilFromSlice: Secondary = {
    label: "Make a stencil",
    title: "A see-through guide picture of where each key sits, for this layout, to design your video around",
    hint: "A guide picture of where the keys sit, for the layout chosen here.",
    run: (o) => openStencil(String(o.profile), `The layout chosen in Split across keys: ${deckProfile(String(o.profile)).label}`),
  };
  // docs/27 #6: both devices. Each stencil is an exact multiple of its screensaver: 15-key 960×544 (2x 480×272), XL
  // 1536×900 (1.5x 1024×600, Elgato's official layout).
  const stencilFromScreensaver: Secondary = {
    label: "Make a stencil",
    title: "A see-through guide picture of where each key sits (exactly 2x the 15-key or 1.5x the XL screensaver), to design your video around",
    run: (o) =>
      o.device === "xl"
        ? openStencil("xl-official", "The XL screensaver: its stencil is 1536×900, exactly 1.5 times the 1024×600 screensaver (Elgato's official layout)", deckScreensaver.id)
        : openStencil("15-calibrated", "The 15-key screensaver: its stencil is 960×544, exactly twice the 480×272 screensaver", deckScreensaver.id),
  };

  /** docs/27 #9: the chosen effect's command, opened in Command Builder's editor to change it or take it to an AI. */
  const voiceToCommandBuilder: Secondary = {
    label: "Change it in Command Builder",
    title: "Opens this effect's FFmpeg command in Command Builder, to change it or take it to an AI. This tool stays as it is.",
    disabled: (o) => (chosenEffects(o.effect).length === 1 ? null : "Tick one effect to change it."),
    run: (o) => {
      const { name, command, ext } = voiceEffectCommand(o);
      saveAsTool(name)(command, ext);
    },
  };

  return (
    <FfmpegContext.Provider value={ffmpegInUse}>
    <div className={`app${library ? " area-library" : ""}`} data-library-tint="on">
      <header className="titlebar">
        <img className="titlebar-logo" src={logo} alt="" />
        <span className="brand">SPICY SPLEEN</span>
        <span className="brand-slash">/</span>
        <span className="brand-sub">Media Toolkit</span>
        <div className="titlebar-spacer" />
        {library ? (
          <button className={`status-pill online ${hasTmdbKey ? "ready" : "fallback"}`} onClick={() => setSection("settings")} title="Online lookups: Settings">
            <span className="status-dot" />
            {onlineStatusText(hasTmdbKey)}
          </button>
        ) : (
          <StatusPill status={status} onClick={() => setSection(status && !status.ok ? "setup" : "settings")} />
        )}
      </header>

      <nav className="sidebar">
        <div className={`nav-group${navArea === "tools" ? " current" : ""}`}>TOOLS</div>
        {SECTIONS.map((s) => (
          <NavItem
            key={s.id}
            label={s.label}
            icon={s.icon}
            active={section === s.id}
            flash={s.id === "mytools" && flashMyTools > 0 ? flashMyTools : 0}
            disabled={!s.ready}
            title={s.ready ? undefined : `Coming ${s.milestone ? `in milestone ${s.milestone}` : "later"}`}
            onClick={() => setSection(s.id)}
          />
        ))}
        <div className={`nav-group${navArea === "library" ? " current" : ""}`}>LIBRARY</div>
        <NavItem label={MEDIA_ORGANIZER_NAME} icon="tv" active={section === "kodi"} title={MEDIA_ORGANIZER_HINT} onClick={() => setSection("kodi")} />
        <div className="sidebar-spacer" />
        <NavItem label="Settings" icon="gear" active={section === "settings"} onClick={() => setSection("settings")} />
        <NavItem label="About" icon="info" active={section === "about"} onClick={() => setSection("about")} />
      </nav>

      <main className="main">
        {settingsNotice && (
          <div className="notice-bar error settings-notice" role="alert">
            <span>{settingsNotice}</span>
            <button className="btn btn-outline btn-small" onClick={() => setSettingsNotice(null)}>
              OK
            </button>
          </div>
        )}
        {/* Screens stay mounted so the file list survives switching sections. */}
        <div hidden={section !== "start"}>
          <StartScreen ffmpegReady={ffmpegReady} gpus={gpus} onOpenTool={openTool} onFileInfo={openFileInfo} onOpenClips={openClips} onOpenOrganizer={sendToKodi} onSavedToMyTools={() => setFlashMyTools(Date.now())} />
        </div>
        <div hidden={section !== "shrink"} className="screen-fill">
          <ToolScreen recipe={compressHevc} title="SHRINK" subtitle="Save space: a much smaller video, with a small loss of quality." icon="shrink" ffmpegReady={ffmpegReady} queue={queue} gpus={gpus} handoff={handoff} onSaveAsTool={saveAsTool("Shrink")} onSendToKodi={sendToKodi} onOpenChangeFileType={openChangeFileType} />
        </div>
        <div hidden={section !== "publish"} className="screen-fill">
          <ToolScreen recipe={publishUpload} title="PREPARE FOR UPLOAD" subtitle="Make a video that plays or uploads anywhere, or fits a size limit." icon="publish" ffmpegReady={ffmpegReady} queue={queue} gpus={gpus} handoff={handoff} onSaveAsTool={saveAsTool("Prepare for Upload")} onOpenChangeFileType={openChangeFileType} />
        </div>
        <div hidden={section !== "clips"} className="screen-fill">
          <ClipCutterScreen active={section === "clips"} ffmpegReady={ffmpegReady} queue={queue} incoming={clipsIncoming} />
        </div>
        <div hidden={section !== "streamdeck"} className="screen-fill">
          <SectionScreen
            title="STREAM DECK"
            subtitle="Screensavers, buttons and key art"
            icon="grid"
            request={tabRequest}
            tip="Tip: the Stream Deck screen looks flatter than a monitor. Raise saturation 10–20 and contrast 10–15, and judge your artwork at 144×144, 100% zoom."
            tools={[
              // docs/27 #5: one tab per tool. Extract frames and Rebuild are hidden: their tab shows only when a saved
              // preset (or an old link) opens them, so nothing saved stops working. The stencil is a page with Back.
              toolTab(deckScreensaver, "grid", { secondary: stencilFromScreensaver }),
              toolTab(deckButton, "grid"),
              toolTab(deckSliceKeys, "grid", { secondary: stencilFromSlice }),
              toolTab(spriteSlice, "grid"),
              toolTab(webpLoopCount, "grid"),
              toolTab(deckStencil, "grid", { page: { backTo: deckSliceKeys.id } }),
              toolTab(webpExtractFrames, "grid"), // hidden (recipe.hidden)
              toolTab(webpRebuild, "grid"), // hidden
            ]}
          />
        </div>
        <div hidden={section !== "transparent"} className="screen-fill">
          <SectionScreen
            title="OVERLAYS & STINGERS"
            subtitle="See-through video for OBS and video editors"
            icon="checker"
            request={tabRequest}
            tip="For OBS: Transparent WebM for stingers and overlays. ProRes 4444 only when an editor asks for it (much bigger files)."
            tools={[
              toolTab(transparentWebm, "checker"),
              toolTab(alphaProres, "checker"),
              toolTab(stingerAddAudio, "checker"),
              toolTab(stingerSound, "checker"),
            ]}
          />
        </div>
        <div hidden={section !== "audio"} className="screen-fill">
          <SectionScreen
            title="AUDIO"
            subtitle="Save, fix, change or remove sound"
            icon="audio"
            request={tabRequest}
            tools={[
              ...[audioExtract, audioNormalize, audioRepair, audioReplace, audioRemove].map((r) => toolTab(r, "audio")),
              toolTab(voiceEffects, "audio", { secondary: voiceToCommandBuilder }),
            ]}
          />
        </div>
        <div hidden={section !== "utilities"} className="screen-fill">
          <SectionScreen
            title="UTILITIES"
            subtitle="Small jobs, done quickly"
            icon="wrench"
            request={tabRequest}
            tools={[
              // File info was merged into Inspect (Raw details) on 2026-11-24.
              toolTab(changeContainer, "wrench"),
              toolTab(subtitlesExtract, "wrench"),
              toolTab(subtitlesAdd, "wrench"),
              toolTab(convertImages, "wrench"),
              // docs/25 step 2: replaced by Convert images; hidden (recipe.hidden), a preset still opens them.
              ...[imageToJpeg, iconPreviews].map((r) => toolTab(r, "wrench")),
              // docs/25 step 1: hidden; their tab shows only when a saved preset (or an old link) opens them.
              ...[frameSlice, frameStitch].map((r) => toolTab(r, "wrench")),
            ]}
          />
        </div>
        <div hidden={section !== "inspect"} className="screen-fill">
          <InspectScreen ffmpegReady={ffmpegReady} open={inspectOpen} onOpenTool={openToolWithFile} />
        </div>
        <div hidden={section !== "mytools"} className="screen-fill">
          <MyToolsScreen ffmpegReady={ffmpegReady} queue={queue} gpus={gpus} seed={toolSeed} onOpenPreset={openPreset} />
        </div>
        <div hidden={section !== "kodi"} className="screen-fill">
          <NameForKodiScreen incoming={kodiIncoming} hasTmdbKey={hasTmdbKey} />
        </div>
        <div hidden={section !== "setup"} className="screen-fill">
          <SetupScreen active={section === "setup"} status={status} setStatus={setStatus} hardware={hardware} onDone={() => setSection("start")} />
        </div>
        <div hidden={section !== "about"} className="screen-fill">
          <AboutScreen status={status} />
        </div>
        <div hidden={section !== "settings"}>
          <SettingsScreen
            status={status}
            setStatus={setStatus}
            hardware={hardware}
            onRetest={async () => {
              setHardware("testing");
              setHardware(await window.spicy.hardwareRetest());
            }}
          />
        </div>
      </main>
    </div>
    </FfmpegContext.Provider>
  );
}

function NavItem(props: { label: string; icon: string; active: boolean; flash?: number; disabled?: boolean; title?: string; onClick: () => void }) {
  // `key` restarts the flash animation when it is asked for again.
  return (
    <button key={props.flash || undefined} className={`nav-item${props.active ? " active" : ""}${props.flash ? " flash" : ""}`} disabled={props.disabled} title={props.title} onClick={props.onClick}>
      <Icon name={props.icon} size={24} />
      {props.label}
    </button>
  );
}

function StatusPill({ status, onClick }: { status: FfmpegStatus | null; onClick: () => void }) {
  const state = status === null ? "checking" : status.ok ? "ready" : "missing";
  const text = { checking: "Checking FFmpeg…", ready: "FFmpeg ready", missing: "FFmpeg not found" }[state];
  return (
    <button className={`status-pill ${state}`} onClick={onClick} title="FFmpeg settings">
      <span className="status-dot" />
      {text}
    </button>
  );
}
