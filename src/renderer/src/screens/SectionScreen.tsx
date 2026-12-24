// A sidebar section holding several tools (Stream Deck, Overlays & Stingers, Audio, Utilities): the
// section's title in the same place as on every other page, then a row of tabs, one tool screen
// each. Every tool stays mounted so its file list survives switching tabs.
//
// docs/27 #5 (owner, 2026-12-23): one tab per tool, and nothing jumps: the tab row, the title line and each tool's
// intro row have the same height on every tab, so the file and settings boxes stay in exactly the same place.
// A tool can be a "page" instead of a tab (Make a stencil): opened by a button in another tool, with "← Back".
// A tool can be hidden: its tab only shows once something opens it (a saved preset, an old link), so nothing saved
// stops working.

import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";

/** "← Back to Screensaver" on a page opened from another tab. */
export interface BackLink {
  label: string;
  go: () => void;
}

export interface SectionTool {
  id: string;
  label: string;
  render: (back?: BackLink) => ReactNode;
  /** Hidden: its tab shows only once it is opened by a request (a preset for it), then stays for the session. */
  hidden?: boolean;
  /** Not a tab: a page opened by a button in another tool; "← Back" returns to `backTo` (or to where it came from). */
  page?: { backTo: string };
}

/** The tab that holds the tool `id`; null when the section doesn't hold it. */
export function tabFor(tools: Pick<SectionTool, "id">[], id: string): { tab: string } | null {
  return tools.some((t) => t.id === id) ? { tab: id } : null;
}

/** `request`: open this tab (the Start screen sends people to a tool); `n` changes on each request. */
export function SectionScreen({
  title,
  icon,
  tools,
  tip,
  request,
  subtitle,
}: {
  title: string;
  /** The section's own line beside the title, the same on every tab (docs/27 A); each tab's own line is in its tool's intro row. */
  subtitle?: string;
  icon: string;
  tools: SectionTool[];
  tip?: string;
  /** `back`: where "← Back" goes on a page, when it was opened from another tab (Screensaver → stencil). */
  request?: { id: string; n: number; back?: string } | null;
}) {
  const [active, setActive] = useState(tools.find((t) => !t.hidden && !t.page)?.id ?? tools[0].id);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  /** Per page: the tab "← Back" returns to instead of the page's own backTo. */
  const [backTab, setBackTab] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!request) return;
    const found = tabFor(tools, request.id);
    if (!found) return;
    setActive(found.tab);
    setBackTab((m) => {
      const { [found.tab]: _old, ...rest } = m;
      return request.back && tools.some((t) => t.id === request.back) ? { ...rest, [found.tab]: request.back } : rest;
    });
    if (tools.find((t) => t.id === found.tab)?.hidden) setRevealed((s) => new Set(s).add(found.tab));
  }, [request?.n]);
  const backFor = (t: SectionTool): BackLink | undefined => {
    if (!t.page) return undefined;
    const to = backTab[t.id] ?? t.page.backTo;
    return {
      label: tools.find((x) => x.id === to)?.label ?? "the tool",
      go: () => {
        setActive(to);
        setBackTab((m) => {
          const { [t.id]: _gone, ...rest } = m;
          return rest;
        });
      },
    };
  };
  return (
    <div className="section-screen">
      <div className="page-heading section-heading">
        <span className="page-heading-icon">
          <Icon name={icon} size={34} />
        </span>
        <h1>{title}</h1>
        {subtitle && (
          <>
            <span className="page-heading-divider" />
            <span className="page-heading-sub" title={subtitle}>
              {subtitle}
            </span>
          </>
        )}
      </div>
      <div className="tool-tabs" role="tablist">
        {tools
          .filter((t) => !t.page && (!t.hidden || revealed.has(t.id) || active === t.id))
          .map((t) => (
            <button key={t.id} role="tab" aria-selected={active === t.id} className={`tool-tab${active === t.id ? " active" : ""}`} onClick={() => setActive(t.id)}>
              {t.label}
            </button>
          ))}
        {tip && (
          <span className="section-tip" title={tip}>
            <span className="section-tip-full">{tip}</span>
            <span className="section-tip-short">ⓘ Tip</span>
          </span>
        )}
      </div>
      {tools.map((t) => (
        <div key={t.id} className="section-tool" hidden={active !== t.id}>
          {t.render(backFor(t))}
        </div>
      ))}
    </div>
  );
}
