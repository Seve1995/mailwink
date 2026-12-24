// The extension's own small window for new mail. It closes by itself, later
// if the pointer is on it. It is given only message IDs and asks Gmail for the rest.
import { gmail } from "./lib/gmail.js";
import { header, sender } from "./lib/mime.js";
import { getAccounts, getSession, setSession } from "./lib/store.js";
import { decodeEntities, el, errorText, iconButton, t } from "./lib/ui.js";

const SHOWN = 3;
const SECONDS = 10;
const SECONDS_IN_USE = 60;
const list = document.getElementById("list");
const rows = new Map(); // message ID -> element
let total = 0;
let timer;

const { id: windowId } = await chrome.windows.getCurrent();

function wait(seconds) {
  clearTimeout(timer);
  timer = setTimeout(() => window.close(), seconds * 1000);
}

// Bottom right of the screen, as tall as its content.
async function place(width, height) {
  const place = {
    width,
    height,
    left: screen.availLeft + screen.availWidth - width - 12,
    top: screen.availTop + screen.availHeight - height - 12,
  };
  await setSession("noticePlace", place); // the next one opens directly there
  await chrome.windows.update(windowId, place);
}
const fit = () => place(400, list.offsetHeight + outerHeight - innerHeight);

function drop(id) {
  rows.get(id).remove();
  rows.delete(id);
  if (rows.size) fit();
  else window.close();
}

async function open(email, messageId) {
  if (messageId === "sample") return window.close();
  clearTimeout(timer);
  await setSession("open", { email, messageId });
  await chrome.windows.update(windowId, {
    width: 460,
    height: 640,
    left: screen.availLeft + screen.availWidth - 472,
    top: screen.availTop + Math.max(0, screen.availHeight - 652),
  });
  location.replace("popup.html");
}

function row(api, email, several, message) {
  const act = (icon, label, task) =>
    iconButton(icon, t(label), async (event) => {
      event.currentTarget.disabled = true;
      try {
        await task();
        chrome.runtime.sendMessage({ type: "check" }).catch(() => {});
        drop(message.id);
      } catch (error) {
        list.append(el("p", { className: "error" }, errorText(error)));
        fit();
      }
    });
  return el(
    "article",
    {},
    el(
      "button",
      { type: "button", className: "open", onclick: () => open(email, message.id) },
      el("span", { className: "from", title: sender(message).email }, sender(message).name),
      el("span", {}, header(message.payload, "Subject") || t("noSubject")),
      el("span", { className: "muted" }, several ? email : decodeEntities(message.snippet)),
    ),
    act("read", "markRead", () => api.markRead([message.id])),
    act("trash", "trash", () => api.trash(message.id)),
  );
}

async function draw() {
  const news = (await getSession("notice")) ?? [];
  const accounts = await getAccounts();
  const waiting = news.filter(({ id }) => !rows.has(id));
  total += waiting.length;
  for (const { email, id } of waiting.slice(-SHOWN)) {
    if (id === "sample") {
      const headers = [{ name: "From", value: `${t("sampleFrom")} <anna@example.com>` }, { name: "Subject", value: t("sampleSubject") }];
      const nothing = { markRead: async () => {}, trash: async () => {} };
      rows.set(id, row(nothing, "", false, { id, snippet: t("sampleText"), payload: { headers } }));
      list.prepend(rows.get(id));
      continue;
    }
    const account = accounts.find((a) => a.email === email);
    if (!account) continue;
    const api = gmail(account);
    const message = await api.summary(id).catch(() => null);
    if (!message || rows.has(id)) continue;
    rows.set(id, row(api, email, accounts.length > 1, message));
    list.prepend(rows.get(id));
  }
  for (const id of [...rows.keys()].slice(0, -SHOWN)) {
    rows.get(id).remove();
    rows.delete(id);
  }
  if (!rows.size) return window.close();
  list.querySelector("p")?.remove();
  if (total > rows.size) list.append(el("p", { className: "muted" }, t("newMessages", total)));
  document.title = total > 1 ? `${t("newMessages", total)} – ${t("extName")}` : t("extName");
  await fit();
  wait(document.body.matches(":hover") ? SECONDS_IN_USE : SECONDS);
}

let drawing = draw();
chrome.storage.session.onChanged.addListener(({ notice }) => {
  if (notice?.newValue) drawing = drawing.then(draw);
});
document.documentElement.lang = chrome.i18n.getUILanguage();
document.addEventListener("mouseenter", () => wait(SECONDS_IN_USE));
document.addEventListener("mouseleave", () => wait(SECONDS));
