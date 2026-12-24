// Prints the user guide Markdown to PDF with Electron (run by scripts/build-guide.js):
//   electron scripts/guide-pdf.js <guide.md> <guide.pdf>
// Handles the Markdown the guide uses: headings, paragraphs, bold/italic/code, lists (one level
// of nesting), numbered lists, tables, code blocks and rules.

const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const [mdPath, pdfPath] = process.argv.slice(-2);

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function inline(s) {
  const parts = s.split(/(`[^`]+`)/g);
  return parts
    .map((p) =>
      p.startsWith("`") && p.endsWith("`") && p.length > 1
        ? `<code>${esc(p.slice(1, -1))}</code>`
        : esc(p)
            .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
            .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>"),
    )
    .join("");
}

function toHtml(md) {
  const lines = md.split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
      i++;
      out.push(`<pre>${esc(code.join("\n"))}</pre>`);
      continue;
    }
    const h = /^(#{1,4}) (.*)$/.exec(line);
    if (h) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      i++;
      continue;
    }
    if (/^---\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) rows.push(lines[i]);
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r) => !/^\|[\s|:-]+\|$/.test(r));
      out.push(
        `<table><thead><tr>${cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") +
          "</tbody></table>",
      );
      continue;
    }
    if (/^(- |\d+\. )/.test(line)) {
      const ordered = /^\d+\. /.test(line);
      const items = [];
      for (; i < lines.length && (/^(- |\d+\. )/.test(lines[i]) || /^ {2,}\S/.test(lines[i])); i++) {
        const l = lines[i];
        if (/^ {2,}- /.test(l)) (items[items.length - 1].sub ??= []).push(l.trim().slice(2));
        else if (/^ {2,}\S/.test(l)) items[items.length - 1].text += " " + l.trim();
        else items.push({ text: l.replace(/^(- |\d+\. )/, "") });
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((it) => `<li>${inline(it.text)}${it.sub ? `<ul>${it.sub.map((s) => `<li>${inline(s)}</li>`).join("")}</ul>` : ""}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() && !/^(#|```|\||- |\d+\. |---)/.test(lines[i]); i++) para.push(lines[i]);
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("\n");
}

const CSS = `
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: "Segoe UI", sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1a2233; }
  h1, h2, h3, h4 { font-family: Bahnschrift, "Segoe UI", sans-serif; color: #0b1426; line-height: 1.2; }
  h1 { font-size: 24pt; border-bottom: 3px solid #ff7a2b; padding-bottom: 6px; }
  h2 { font-size: 16pt; margin-top: 22pt; border-bottom: 1px solid #c9d3e3; padding-bottom: 3px; page-break-after: avoid; }
  h3 { font-size: 12.5pt; margin-top: 14pt; color: #b4501a; page-break-after: avoid; }
  code { font-family: Consolas, monospace; font-size: 9pt; background: #eef2f8; padding: 0 3px; border-radius: 3px; }
  pre { font-family: Consolas, monospace; font-size: 8pt; background: #eef2f8; border-left: 3px solid #2f8cff; padding: 6px 8px; white-space: pre-wrap; word-break: break-all; page-break-inside: avoid; }
  table { border-collapse: collapse; margin: 6pt 0; width: 100%; }
  th, td { border: 1px solid #c9d3e3; padding: 3px 6px; text-align: left; vertical-align: top; }
  th { background: #0b1426; color: #fff; }
  hr { border: 0; border-top: 1px solid #c9d3e3; margin: 16pt 0; }
  li { margin: 2pt 0; }
`;

app.whenReady().then(async () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Spicy Spleen User Guide</title><style>${CSS}</style></head><body>${toHtml(fs.readFileSync(mdPath, "utf8"))}</body></html>`;
  const tmp = path.join(os.tmpdir(), `spicy-guide-${process.pid}.html`);
  fs.writeFileSync(tmp, html, "utf8");
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  await win.loadFile(tmp);
  const pdf = await win.webContents.printToPDF({
    pageSize: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#667">Spicy Spleen Media Toolkit: User Guide · page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    margins: { marginType: "custom", top: 0.6, bottom: 0.7, left: 0.6, right: 0.6 },
  });
  fs.writeFileSync(pdfPath, pdf);
  fs.rmSync(tmp, { force: true });
  console.log(`Wrote ${pdfPath}`);
  app.quit();
});
