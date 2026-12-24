// Makes release/CLStudioVDL-User-Guide.pdf from docs/USER_GUIDE.md (with the screenshots).
// Run with Electron: npm run guide:pdf   (Linux needs a display, e.g. xvfb-run)
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { marked } = require("marked");

// Every heading gets the same address as on GitHub, so the links inside the guide work in the PDF too.
const anchor = h => h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim().toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, "").replace(/ /g, "-");
marked.use({ renderer: { heading({ tokens, depth }) { const text = this.parser.parseInline(tokens); return `<h${depth} id="${anchor(text)}">${text}</h${depth}>\n`; } } });

const root = path.join(__dirname, "..");
const md = fs.readFileSync(path.join(root, "docs", "USER_GUIDE.md"), "utf8")
  .replace(/\]\((?!https?:|#)([\w./-]+\.md)/g, "](https://github.com/vatanaksambath/CLStudioVDL/blob/main/docs/$1");          // other pages are not in the PDF: link to them on GitHub
const version = require(path.join(root, "package.json")).version;
const css = `
  @font-face { font-family: "Khmer"; font-weight: 100 700; src: url("../node_modules/@fontsource-variable/kantumruy-pro/files/kantumruy-pro-khmer-wght-normal.woff2"); unicode-range: U+1780-17FF, U+19E0-19FF, U+200B-200D, U+25CC; }
  @page { size: A4; margin: 16mm 15mm; }
  body { font-family: "Khmer", "Segoe UI", Inter, "Noto Sans", Arial, sans-serif; font-size: 10.5pt; line-height: 1.5; color: #161a22; }
  h1 { font-size: 24pt; margin: 0 0 4pt; color: #111; } h1 + p { color: #555; }
  h2 { font-size: 16pt; margin: 22pt 0 6pt; padding-top: 6pt; border-top: 2px solid #ffc83c; break-after: avoid; }
  h3 { font-size: 12.5pt; margin: 14pt 0 4pt; break-after: avoid; }
  img { max-width: 100%; border: 1px solid #ddd; border-radius: 6px; margin: 6pt 0; break-inside: avoid; }
  code { background: #f2f3f6; padding: 0 3pt; border-radius: 3px; font-size: 9.5pt; }
  table { border-collapse: collapse; width: 100%; margin: 6pt 0; break-inside: avoid; } th, td { border: 1px solid #ddd; padding: 4pt 6pt; text-align: left; vertical-align: top; } th { background: #faf6e8; }
  blockquote { margin: 8pt 0; padding: 6pt 10pt; background: #fff8e1; border-left: 4px solid #ffc83c; border-radius: 4px; }
  a { color: #1d4ed8; text-decoration: none; } li { margin: 2pt 0; }
  .cover { text-align: center; margin: 120pt 0 0; } .cover img { width: 120px; border: 0; } .cover h1 { font-size: 34pt; } .cover p { font-size: 13pt; color: #555; }
  .cover + * { break-before: page; }`;
const icon = path.join(root, "build", "icon.png");
const html = `<!doctype html><html><head><meta charset="utf-8"><title>CLStudioVDL ${version}: user guide</title><style>${css}</style></head><body>
  <div class="cover">${fs.existsSync(icon) ? `<img src="../build/icon.png">` : ""}<h1>CLStudioVDL</h1><p>User guide · version ${version}</p></div>
  ${marked.parse(md.replace(/^# .*\n/, ""))}</body></html>`;
const tmp = path.join(root, "docs", ".guide-print.html");   // next to the screenshots, so their paths work

app.whenReady().then(async () => {
  fs.writeFileSync(tmp, html);
  const w = new BrowserWindow({ show: false, width: 900, height: 1200 });
  try {
    await w.loadFile(tmp);
    await w.webContents.executeJavaScript("Promise.all([...document.images].map(i => i.complete ? 1 : new Promise(r => { i.onload = i.onerror = r; })))");
    await w.webContents.executeJavaScript("document.fonts.ready.then(() => 1)");
    const pdf = await w.webContents.printToPDF({ pageSize: "A4", printBackground: true, margins: { marginType: "default" }, generateTaggedPDF: true, generateDocumentOutline: true });
    fs.mkdirSync(path.join(root, "release"), { recursive: true });
    const out = path.join(root, "release", "CLStudioVDL-User-Guide.pdf");
    fs.writeFileSync(out, pdf);
    console.log(`PDF: ${out} (${Math.round(pdf.length / 1024)} KB)`);
  } finally { fs.rmSync(tmp, { force: true }); app.quit(); }
});
