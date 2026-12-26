import { PAGE_SIZE, gmail } from "./lib/gmail.js";
import { knownMessages, saveList, savedList } from "./lib/lists.js";
import { buildReply, header, parseAddresses, readBody, repliesElsewhere, replyRecipients, sender } from "./lib/mime.js";
import { emailDocument } from "./lib/sanitize.js";
import { getAccounts, getSession, getSettings, setSession } from "./lib/store.js";
import { avatar, decodeEntities, el, errorText, iconButton, labelledButton, t } from "./lib/ui.js";

const bar = document.getElementById("bar");
const notice = document.getElementById("notice");
const view = document.getElementById("view");
const toast = document.getElementById("toast");

let accounts, settings, account, api;
let unreadOnly = true;
let messages = [];
let loaded = false; // whether the list has been fetched for this account
let openId = null;
let nextPageToken;
let changes = 0; // counts the actions, so that a list requested before one is requested again
let visit = 0; // changes at every navigation, so late answers are ignored
let toastTimer;

const locale = chrome.i18n.getUILanguage();
const subjectOf = (message) => header(message.payload, "Subject") || t("noSubject");
const has = (message, label) => message.labelIds?.includes(label);
// The open message and its row in the list are separate copies: update both.
const setLabel = (message, label, on) => {
  for (const copy of new Set([message, ...messages.filter((m) => m.id === message.id)])) {
    copy.labelIds = (copy.labelIds ?? []).filter((l) => l !== label);
    if (on) copy.labelIds.push(label);
  }
  remember();
};
// Keeps the list for the next time the popup opens.
const remember = () => {
  if (!loaded && !messages.length) return;
  const list = unreadOnly ? messages.filter((m) => has(m, "UNREAD")) : messages;
  saveList(account, unreadOnly, list.slice(0, PAGE_SIZE));
};
const refreshBadge = () => chrome.runtime.sendMessage({ type: "check" }).catch(() => {});
const openTab = (url) => chrome.tabs.create({ url });
const gmailUrl = (path = "inbox") =>
  `https://mail.google.com/mail/?authuser=${encodeURIComponent(account.email)}#${path}`;
const composeUrl = () => `https://mail.google.com/mail/?authuser=${encodeURIComponent(account.email)}&view=cm&fs=1&tf=1`;

function when(message) {
  const date = new Date(Number(message.internalDate));
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(locale, today ? { timeStyle: "short" } : { day: "numeric", month: "short" });
}

function showError(error) {
  const text = el("span", { className: "error" }, errorText(error));
  const reconnect = ["expired", "scope"].includes(error?.code);
  notice.replaceChildren(
    text,
    reconnect
      ? el("button", { type: "button", className: "primary", onclick: () => openOptions(account.email) }, t("reconnect"))
      : "",
  );
  notice.hidden = false;
}

function openOptions(email) {
  openTab(chrome.runtime.getURL(`options.html${email ? `#${encodeURIComponent(email)}` : ""}`));
}

function showToast(text, undo) {
  clearTimeout(toastTimer);
  toast.replaceChildren(
    el("span", {}, text),
    undo ? el("button", { type: "button", onclick: () => ((toast.hidden = true), undo()) }, t("undo")) : "",
  );
  toast.hidden = false;
  toastTimer = setTimeout(() => (toast.hidden = true), undo ? 8000 : 4000);
}

// Runs a change at Gmail, then updates the badge. Resolves to whether it worked.
async function attempt(task) {
  notice.hidden = true;
  try {
    await task();
    changes++;
    refreshBadge();
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

// ---- List ----

async function showCount() {
  const count = bar.querySelector(".count");
  const state = await getSession(`state:${account.email}`);
  if (count) count.textContent = state?.unread ? String(state.unread) : "";
}

function listBar() {
  document.body.classList.remove("reading");
  const picker =
    accounts.length > 1
      ? el(
          "select",
          {
            className: "title",
            "aria-label": t("account"),
            onchange: (event) => (selectAccount(event.target.value), loadList()),
          },
          ...accounts.map(({ email }) => el("option", { value: email, selected: email === account.email }, email)),
        )
      : el("span", { className: "title", title: account.email }, account.email);
  const segment = (label, value, ...more) =>
    el(
      "button",
      { type: "button", "aria-pressed": String(unreadOnly === value), onclick: () => ((unreadOnly = value), loadList()) },
      label,
      ...more,
    );
  bar.replaceChildren(
    avatar({ name: account.email, email: account.email }),
    picker,
    iconButton("refresh", t("refresh"), () => (refreshBadge(), loadList()), { className: "icon refresh" }),
    iconButton("open", t("openGmail"), () => openTab(gmailUrl())),
    iconButton("settings", t("options"), () => openOptions()),
    el(
      "div",
      { className: "tools" },
      el(
        "div",
        { className: "segments", role: "group", "aria-label": t("show") },
        segment(t("showUnread"), true, el("span", { className: "count" })),
        segment(t("showAll"), false),
      ),
      el("span", { className: "space" }),
      iconButton("allRead", t("markAllRead"), markAllRead),
      labelledButton("compose", t("compose"), () => openTab(composeUrl()), "compose"),
    ),
  );
  showCount();
}

async function loadList() {
  const current = ++visit;
  openId = null;
  notice.hidden = true;
  listBar();
  const saved = await savedList(account, unreadOnly);
  if (current !== visit) return;
  loaded = false;
  messages = saved ?? [];
  nextPageToken = undefined;
  // What is known appears at once; the answer from Gmail then corrects it.
  if (messages.length) drawList();
  else view.replaceChildren(el("p", { className: "empty" }, t("loading")));
  document.body.classList.add("busy");
  try {
    const known = await knownMessages(account);
    let page, before;
    do {
      before = changes;
      page = await api.list({ unreadOnly, known });
      if (current !== visit) return;
    } while (before !== changes);
    const look = (list) => list.map((m) => [m.id, has(m, "UNREAD"), has(m, "STARRED")]).join();
    const same = messages.length && !page.nextPageToken && look(messages) === look(page.messages);
    ({ messages, nextPageToken } = page);
    loaded = true;
    remember();
    if (!same) drawList();
  } catch (error) {
    if (current !== visit) return;
    if (!messages.length) view.replaceChildren();
    showError(error);
  } finally {
    if (current === visit) document.body.classList.remove("busy");
  }
}

async function loadMore(event) {
  const current = visit;
  event.target.disabled = true;
  try {
    const page = await api.list({ unreadOnly, pageToken: nextPageToken });
    if (current !== visit) return;
    const known = new Set(messages.map((m) => m.id));
    messages.push(...page.messages.filter((m) => !known.has(m.id)));
    nextPageToken = page.nextPageToken;
    drawList();
  } catch (error) {
    event.target.disabled = false;
    showError(error);
  }
}

function drawList() {
  const scroll = view.scrollTop;
  if (!messages.length && !nextPageToken) {
    view.replaceChildren(el("p", { className: "empty" }, t(unreadOnly ? "emptyUnread" : "emptyAll")));
    return;
  }
  view.replaceChildren(
    ...messages.map(drawRow),
    nextPageToken ? el("button", { type: "button", className: "plain more", onclick: loadMore }, t("loadMore")) : "",
  );
  view.scrollTop = scroll;
}

function drawRow(message) {
  const unread = has(message, "UNREAD");
  const [read, star, ...others] = actionButtons(message);
  return el(
    "article",
    { className: unread ? "row unread" : "row" },
    el(
      "button",
      { type: "button", className: "open", onclick: () => openMessage(message.id) },
      avatar(sender(message)),
      el(
        "span",
        { className: "text" },
        el(
          "span",
          { className: "top" },
          el("span", { className: "from", title: sender(message).email }, sender(message).name),
          el("time", {}, when(message)),
        ),
        el("span", { className: "subject" }, subjectOf(message)),
        el("span", { className: "snippet" }, decodeEntities(message.snippet)),
      ),
    ),
    el("div", { className: "actions" }, read, ...others, openButton(message)),
    star,
  );
}

// ---- Actions, shared by the list and the open message ----

function actionButtons(message) {
  const unread = has(message, "UNREAD");
  const starred = has(message, "STARRED");
  return [
    iconButton(unread ? "read" : "unread", t(unread ? "markRead" : "markUnread"), () => setRead(message, unread)),
    iconButton("star", t(starred ? "unstar" : "star"), () => setStar(message, !starred), {
      className: starred ? "icon starred" : "icon",
      "aria-pressed": String(starred),
    }),
    iconButton("archive", t("archive"), () => remove(message, "archive", "unarchive", "archived")),
    iconButton("spam", t("spam"), () => remove(message, "spam", "unspam", "markedSpam")),
    iconButton("trash", t("trash"), () => remove(message, "trash", "untrash", "trashed")),
  ];
}

const openButton = (message) =>
  iconButton("open", t("openGmail"), () => openTab(gmailUrl(`all/${encodeURIComponent(message.threadId)}`)));

function redraw(message) {
  if (!openId) drawList();
  else if (openId === message.id) messageBar(message);
}

async function setRead(message, read) {
  if (await attempt(() => (read ? api.markRead([message.id]) : api.markUnread([message.id])))) {
    setLabel(message, "UNREAD", !read);
    redraw(message);
  }
}

async function setStar(message, on) {
  if (await attempt(() => api.star(message.id, on))) {
    setLabel(message, "STARRED", on);
    redraw(message);
  }
}

async function remove(message, action, inverse, done) {
  const target = api;
  if (!(await attempt(() => target[action](message.id)))) return;
  messages = messages.filter((m) => m.id !== message.id);
  remember();
  if (!openId || openId === message.id) backToList();
  showToast(t(done), async () => {
    if ((await attempt(() => target[inverse](message.id))) && target === api && !openId) loadList();
  });
}

async function markAllRead() {
  const target = api;
  const changed = messages.filter((m) => has(m, "UNREAD"));
  if (!changed.length) return;
  const ids = changed.map((m) => m.id);
  const mark = (unread) => {
    changed.forEach((m) => setLabel(m, "UNREAD", unread));
    if (!openId && target === api) drawList();
  };
  if (!(await attempt(() => target.markRead(ids)))) return;
  mark(false);
  showToast(t("markedRead", ids.length), async () => {
    if (await attempt(() => target.markUnread(ids))) mark(true);
  });
}

// ---- Open message ----

function backToList() {
  notice.hidden = true;
  if (!loaded) return loadList();
  openId = null;
  visit++;
  listBar();
  drawList();
}

function messageBar(message) {
  document.body.classList.add("reading");
  bar.replaceChildren(
    iconButton("back", t("back"), backToList),
    el("span", { className: "title" }),
    ...(message ? actionButtons(message) : []),
    message ? openButton(message) : "",
  );
}

async function openMessage(id) {
  const current = ++visit;
  openId = id;
  document.body.classList.remove("busy");
  notice.hidden = true;
  messageBar();
  view.replaceChildren(el("p", { className: "empty" }, t("loading")));
  let message, body;
  try {
    message = await api.read(id);
    body = await readBody(message.payload, (attachmentId) => api.attachment(id, attachmentId));
  } catch (error) {
    if (current !== visit) return;
    view.replaceChildren();
    showError(error);
    return;
  }
  if (current !== visit) return;
  const draft = await getSession(draftKey(id));
  messageBar(message);
  drawMessage(message, body, draft);
  if (settings.markReadOnOpen && has(message, "UNREAD") && (await attempt(() => api.markRead([id])))) {
    setLabel(message, "UNREAD", false);
    if (openId === id) messageBar(message);
  }
}

function drawMessage(message, { blocks, attachments }, draft) {
  const from = sender(message);
  const to = parseAddresses(header(message.payload, "To")).map((a) => a.email).join(", ");
  const date = new Date(Number(message.internalDate)).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const frame = el("iframe", { title: t("messageBody") });
  // No scripts, no access to the extension; links may only open a new tab.
  frame.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
  const load = (showImages) => {
    const { source, images } = emailDocument(blocks, { showImages });
    frame.srcdoc = source;
    return images;
  };
  const remote = load(settings.showImages);
  const images =
    remote > 0 &&
    !settings.showImages &&
    el(
      "div",
      { className: "images" },
      el("span", { className: "muted" }, t("imagesBlocked", remote)),
      el(
        "button",
        { type: "button", className: "plain", title: t("showImagesHint"), onclick: () => (load(true), images.remove()) },
        t("showImages"),
      ),
    );
  const footer = el("div", { className: "reply" });
  view.replaceChildren(
    el(
      "div",
      { className: "head" },
      avatar(from),
      el(
        "div",
        {},
        el("h1", {}, subjectOf(message)),
        el("p", {}, from.email && from.email !== from.name ? `${from.name} <${from.email}>` : from.name),
        el("p", { className: "muted" }, to ? `${t("to", to)} · ${date}` : date),
        attachments.length > 0 && el("p", { className: "muted" }, t("attachments", attachments.join(", "))),
      ),
    ),
    images || "",
    frame,
    footer,
  );
  if (draft) drawReply(footer, message, draft);
  else drawReplyButton(footer, message);
}

// ---- Reply ----

const draftKey = (id) => `draft:${account.email}:${id}`;

function drawReplyButton(footer, message) {
  if (!replyRecipients(message).length) return footer.remove();
  footer.replaceChildren(
    el("button", { type: "button", className: "plain", onclick: () => drawReply(footer, message, "").focus() }, t("reply")),
  );
}

function drawReply(footer, message, draft) {
  const key = draftKey(message.id);
  const text = el("textarea", {
    value: draft,
    "aria-label": t("reply"),
    placeholder: t("replyHint"),
    oninput: () => {
      send.disabled = !text.value.trim();
      setSession(key, text.value || undefined); // memory only, in case the popup closes
    },
  });
  const cancel = el(
    "button",
    { type: "button", className: "plain", onclick: () => (setSession(key), drawReplyButton(footer, message)) },
    t("cancel"),
  );
  const send = el(
    "button",
    {
      type: "button",
      className: "primary",
      disabled: !draft.trim(),
      onclick: async () => {
        for (const control of [send, cancel, text]) control.disabled = true;
        if (await attempt(() => api.reply(buildReply(message, text.value), message.threadId))) {
          await setSession(key);
          showToast(t("sent"));
          drawReplyButton(footer, message);
        } else {
          for (const control of [send, cancel, text]) control.disabled = false;
        }
      },
    },
    t("send"),
  );
  footer.replaceChildren(
    el("span", { className: "muted" }, t("to", replyRecipients(message).join(", "))),
    repliesElsewhere(message) ? el("span", { className: "error" }, t("replyElsewhere")) : "",
    text,
    el("div", { className: "send" }, cancel, send),
  );
  return text;
}

// ---- Start ----

function selectAccount(email) {
  account = accounts.find((a) => a.email === email) ?? accounts[0];
  api = gmail(account);
  messages = [];
  loaded = false;
  setSession("selected", account.email);
}

chrome.storage.session.onChanged.addListener((changes) => {
  if (account && changes[`state:${account.email}`]) showCount();
});

async function start() {
  document.documentElement.lang = locale;
  [accounts, settings] = await Promise.all([getAccounts(), getSettings()]);
  if (!accounts.length) {
    view.replaceChildren(
      el(
        "div",
        { className: "empty" },
        el("p", {}, t("noAccounts")),
        el("button", { type: "button", className: "primary", onclick: () => openOptions() }, t("setUp")),
      ),
    );
    return;
  }
  refreshBadge();
  const requested = await getSession("open");
  await setSession("open");
  selectAccount(requested?.email ?? (await getSession("selected")));
  chrome.notifications.getAll((shown) => {
    for (const id of Object.keys(shown)) chrome.notifications.clear(id);
  });
  if (requested?.messageId) openMessage(requested.messageId);
  else loadList();
}

start();
