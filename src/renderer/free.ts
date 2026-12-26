// AI texts without a key: this window leads the user to a free AI chat and back. The work in the app waits until the answer is here.
import type { Api } from "../preload/preload";
import type { FreeAsk } from "../shared/types";
import { copyText, esc, flash, icon, modal, openTab } from "./ui";
import { t, tSaid } from "./i18n";

const api = (window as unknown as { api: Api }).api;
const h = (en: string) => esc(t(en));
const CHATS = [["Gemini", "https://gemini.google.com/app"], ["ChatGPT", "https://chatgpt.com/"], ["Claude", "https://claude.ai/new"]] as const;
let asks: FreeAsk[] = [], open: { id: number; close: () => void } | null = null;

export async function initFree() {
  api.free.onAsk(a => { if (typeof a === "number") asks = asks.filter(x => x.id !== a); else asks.push(a); draw(); });
  asks = await api.free.open(); draw();          // the window was loaded again while a request waits
}

function draw() {
  if (open && !asks.some(a => a.id === open!.id)) { open.close(); open = null; }
  const a = asks[0]; if (open || !a) return;
  const w = modal(`<div class="mhead"><h3>${icon("sparkles")} ${esc(t("Free AI chat: {what}", { what: t(a.title) }))}${a.part ? ` <span class="badge">${esc(t("part {n} of {all}", { n: a.part[0], all: a.part[1] }))}</span>` : ""}</h3></div>
    <p class="mbody">${h("You have no AI key, so a free AI chat writes this for you. You only copy and paste.")}</p>
    <ol class="fsteps">
      <li><b>${h("Open a chat. The request is copied at the same time.")}</b><div class="row wrap">${CHATS.map(([n, url]) => `<button class="primary" data-url="${url}">${icon("link")} ${n}</button>`).join("")}<button data-f="copy">${icon("copy")} ${h("Copy only")}</button></div>
        <small>${h("In the chat press Ctrl + V, then Enter.")}</small></li>
      <li><b>${h("Wait until the chat has finished, then copy its answer.")}</b><small>${h("Use the copy button at the top of the code block.")}</small></li>
      <li><b>${h("Bring the answer back to the app.")}</b><div class="row"><button class="primary" data-f="paste">${icon("clip")} ${h("Paste the answer")}</button></div>
        <textarea rows="3" spellcheck="false" placeholder="${h("or paste it here")}"></textarea><div class="fsay" role="status"></div></li>
    </ol>
    <div class="mfoot"><span class="muted small grow">${h("With a Gemini key (free plan) the app does this by itself.")} <button class="link" data-f="key">${h("Add a key")}</button></span><button data-f="stop">${icon("stop")} ${h("Stop")}</button></div>`, "free", undefined, true);
  open = { id: a.id, close: w.close };
  const say = w.el.querySelector<HTMLElement>(".fsay")!, box = w.el.querySelector("textarea")!; let again = "";
  const answer = async (text: string) => {
    const r = await api.free.answer(a.id, text);
    if (!r) { asks = asks.filter(x => x !== a); return draw(); }
    again = r.again ?? "";
    say.innerHTML = `<div class="hint warn">${icon("warn")}<span>${esc(tSaid(r.text))}${again ? `<br><button data-f="again">${icon("copy")} ${h("Copy this message for the chat")}</button> <small>${h("Send it in the same chat. Then copy the new answer.")}</small>` : ""}</span></div>`;
    box.value = "";
  };
  box.addEventListener("input", () => { if (box.value.trim().length > 1) void answer(box.value); });
  w.el.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button"); if (!b) return;
    if (b.dataset.url) { await copyText(a.text); await api.openUrl(b.dataset.url); }
    if (b.dataset.f === "copy") await copyText(a.text, b);
    if (b.dataset.f === "again") await copyText(again, b);
    if (b.dataset.f === "paste") await answer(await api.free.paste());
    if (b.dataset.f === "stop" || b.dataset.f === "key") { await api.free.stop(a.id); if (b.dataset.f === "key") openTab("settings"); }
  });
}
