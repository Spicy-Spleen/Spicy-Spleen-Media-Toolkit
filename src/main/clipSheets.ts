// Clip Cutter R2a: draws the AI sheets on a canvas and prints the sheet PDFs, in a hidden window of
// Electron itself (no extra dependency, no FFmpeg drawtext). One window per export, closed afterwards so it
// never keeps the app running.

import { BrowserWindow } from "electron";
import type { SheetOp } from "../shared/clipCutter/aiExport";

export interface SheetCanvas {
  draw(layout: { width: number; height: number; ops: SheetOp[] }, frames: Buffer[]): Promise<Buffer>;
  pdf(sheets: Buffer[]): Promise<Buffer>;
  close(): void;
}

/** Runs inside the hidden page: paints the layout's operations and returns a JPEG data URL. Self-contained. */
async function paint(d: { layout: { width: number; height: number; ops: SheetOp[] }; frames: string[] }): Promise<string> {
  const imgs = await Promise.all(
    d.frames.map(
      (src) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => reject(new Error("A frame couldn't be read."));
          i.src = src;
        }),
    ),
  );
  const c = document.createElement("canvas");
  c.width = d.layout.width;
  c.height = d.layout.height;
  const g = c.getContext("2d")!;
  for (const o of d.layout.ops) {
    if (o.kind === "rect") {
      g.fillStyle = o.color;
      g.fillRect(o.x, o.y, o.w, o.h);
    } else if (o.kind === "image") {
      const img = imgs[o.index];
      if (img) g.drawImage(img, o.sx, o.sy, o.sw, o.sh, o.x, o.y, o.w, o.h);
    } else {
      g.fillStyle = o.color;
      g.font = `${o.bold ? "700 " : ""}${o.size}px "Segoe UI", Arial, sans-serif`;
      g.textAlign = o.align ?? "left";
      let t = o.text;
      while (t.length > 2 && g.measureText(t).width > o.maxW) t = t.slice(0, -2) + "…";
      g.fillText(t, o.x, o.y);
    }
  }
  return c.toDataURL("image/jpeg", 0.88);
}

/** Runs inside the hidden page: one sheet per PDF page, scaled to fit. */
function pages(sheets: string[]): number {
  document.head.innerHTML =
    "<style>@page{size:A4 landscape;margin:8mm}html,body{margin:0;background:#fff}div{height:100vh;display:flex;align-items:center;justify-content:center;page-break-after:always}div:last-child{page-break-after:auto}img{max-width:100%;max-height:100%}</style>";
  document.body.innerHTML = sheets.map((s) => `<div><img src="${s}"></div>`).join("");
  return document.images.length;
}

export async function openSheetCanvas(): Promise<SheetCanvas> {
  const win = new BrowserWindow({
    show: false,
    width: 1600,
    height: 1200,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
  });
  await win.loadURL("about:blank");
  const run = <T>(fn: (arg: never) => T | Promise<T>, arg: unknown): Promise<T> => win.webContents.executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg)})`) as Promise<T>;
  const dataUrl = (b: Buffer) => `data:image/jpeg;base64,${b.toString("base64")}`;
  return {
    async draw(layout, frames) {
      const url = await run<string>(paint as never, { layout, frames: frames.map(dataUrl) });
      return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    },
    async pdf(sheets) {
      await run<number>(pages as never, sheets.map(dataUrl));
      // Wait until every image is decoded, so no page prints blank.
      await win.webContents.executeJavaScript("Promise.all([...document.images].map((i) => i.decode().catch(() => null))).then(() => true)");
      return win.webContents.printToPDF({ landscape: true, pageSize: "A4", printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } });
    },
    close() {
      if (!win.isDestroyed()) win.destroy();
    },
  };
}
