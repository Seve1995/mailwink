import { badge, checkAccount } from "./lib/check.js";
import { gmail } from "./lib/gmail.js";
import { prepareLists, savedList } from "./lib/lists.js";
import { header, plain, sender } from "./lib/mime.js";
import { getAccounts, getSession, getSettings, setSession } from "./lib/store.js";
import { decodeEntities, errorText, t } from "./lib/ui.js";
import { wiggle } from "./lib/wiggle.js";

const ALARM = "check";
const LIVE = 5_000;
let queue = Promise.resolve();
let live;
let troubled = false; // offline, busy or expired: the alarm is enough, no need to insist

// The alarm wakes this worker up. In live mode a short timer does the rest: each
// check keeps the worker awake, and the alarm restarts it if the browser stops it.
async function schedule() {
  const { every } = await getSettings();
  const period = every || 0.5;
  const alarm = await chrome.alarms.get(ALARM);
  if (alarm?.periodInMinutes !== period) await chrome.alarms.create(ALARM, { periodInMinutes: period });
  clearTimeout(live);
  if (every === 0 && !troubled) live = setTimeout(() => check().then(schedule), LIVE);
}

async function showBadge(accounts, states) {
  const { text, failed } = badge(states);
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: failed ? "#8a5a00" : "#0b57d0" });
  await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  const lines = accounts.map(({ email }, index) => {
    const state = states[index];
    return `${email}: ${state.error ? errorText(state.error) : t("unreadCount", state.unread)}`;
  });
  await chrome.action.setTitle({ title: [t("extName"), ...lines].join("\n") });
}

async function playSound(tone) {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["AUDIO_PLAYBACK"],
      justification: "Play a short sound when a message arrives",
    });
  }
  await chrome.runtime.sendMessage({ type: "play", tone });
}

// System notifications. They are withdrawn after a while, so that senders and
// subjects do not pile up in the system's notification center.
async function notify(id, options) {
  await chrome.notifications.create(id, {
    type: "basic",
    iconUrl: "icons/128.png",
    silent: true, // the extension plays its own sound, if enabled
    ...options,
  });
  setTimeout(() => chrome.notifications.clear(id), 12_000);
}

const richButtons = () => ({ buttons: [{ title: t("markRead") }, { title: t("trash") }] });

async function announce(account, api, ids, several, rich) {
  const messages = (await Promise.all(ids.slice(-3).map((id) => api.summary(id)))).filter(Boolean);
  if (!messages.length) return;
  const subject = (message) => header(message.payload, "Subject") || t("noSubject");
  const from = several && { contextMessage: account.email };
  if (ids.length > (rich ? 3 : 1)) {
    return notify(`mail|${account.email}|`, {
      title: t("newMessages", ids.length),
      message: messages.map((message) => `${sender(message).name}: ${subject(message)}`).join("\n"),
      ...from,
    });
  }
  for (const message of messages) {
    await notify(`mail|${account.email}|${message.id}`, {
      title: sender(message).name,
      message: rich ? `${subject(message)}\n${plain(decodeEntities(message.snippet))}` : subject(message),
      ...(rich && richButtons()),
      ...from,
    });
  }
}

// Shows what the chosen style looks like, with made-up content.
async function sample(style) {
  if (style === "off") return;
  if (style === "window") return showNotice([{ id: "sample" }]);
  await notify("sample", {
    title: t("sampleFrom"),
    message: style === "rich" ? `${t("sampleSubject")}\n${t("sampleText")}` : t("sampleSubject"),
    ...(style === "rich" && richButtons()),
  });
}

// Opens the extension's own window, or adds to it if it is already there.
async function showNotice(news) {
  const url = chrome.runtime.getURL("notice.html");
  const [shown] = await chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [url] });
  const before = shown ? ((await getSession("notice")) ?? []) : [];
  await setSession("notice", [...before, ...news].slice(-50));
  if (shown) return;
  const place = (await getSession("noticePlace")) ?? { width: 400, height: 130 };
  await chrome.windows.create({ url, type: "popup", focused: false, ...place });
}

async function checkAll() {
  const [accounts, settings] = await Promise.all([getAccounts(), getSettings()]);
  if (accounts.length && !(await chrome.action.getBadgeText({})) && !(await getSession(`state:${accounts[0].email}`))) {
    await chrome.action.setBadgeText({ text: "…" }); // first check since the browser started
  }
  const news = [];
  const outdated = [];
  const states = await Promise.all(
    accounts.map(async (account) => {
      const api = gmail(account);
      const key = `state:${account.email}`;
      const { state, arrivals, changed } = await checkAccount(api, await getSession(key));
      await setSession(key, state);
      if (!state.error && (changed || !(await savedList(account, true)))) outdated.push([account, api]);
      if (arrivals.length) {
        news.push(...arrivals.map((id) => ({ email: account.email, id })));
        if (["text", "rich"].includes(settings.notice)) {
          await announce(account, api, arrivals, accounts.length > 1, settings.notice === "rich").catch(() => {});
        }
      }
      return state;
    }),
  );
  await showBadge(accounts, states);
  troubled = states.some((state) => state.error);
  if (news.length) await tell(news, settings);
  for (const [account, api] of outdated) await prepareLists(account, api).catch(() => {});
}

async function tell(news, settings) {
  if (settings.notice === "window") await showNotice(news).catch(() => {});
  if (settings.sound) await playSound(settings.tone).catch(() => {});
  await wiggle().catch(() => {});
}

// Checks never overlap, so a message is announced only once. One that hangs
// must not stop the following ones.
function check() {
  queue = queue
    .then(() => {
      let timer;
      const limit = new Promise((resolve) => (timer = setTimeout(resolve, 60_000)));
      return Promise.race([checkAll(), limit]).finally(() => clearTimeout(timer));
    })
    .catch(() => {});
  return queue;
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.runtime.openOptionsPage();
  check();
});
chrome.runtime.onStartup.addListener(check);
chrome.alarms.onAlarm.addListener(() => check().then(schedule));
chrome.storage.local.onChanged.addListener((changes) => {
  if (changes.settings) schedule();
  if (changes.accounts) check();
});
chrome.runtime.onMessage.addListener((message, _from, respond) => {
  if (message.type === "check") check().then(respond);
  else if (message.type === "sound") playSound(message.tone).then(respond, respond);
  else if (message.type === "sample") sample(message.style).then(respond, respond);
  else return false;
  return true;
});
chrome.notifications.onClicked.addListener(async (id) => {
  const [kind, email, messageId] = id.split("|");
  chrome.notifications.clear(id);
  if (kind !== "mail") return;
  await setSession("open", { email, messageId });
  try {
    await chrome.action.openPopup();
  } catch {
    await chrome.windows.create({ url: "popup.html", type: "popup", width: 820, height: 660 });
  }
});
chrome.notifications.onButtonClicked.addListener(async (id, button) => {
  const [kind, email, messageId] = id.split("|");
  chrome.notifications.clear(id);
  const account = (await getAccounts()).find((a) => a.email === email);
  if (kind !== "mail" || !account) return;
  const api = gmail(account);
  try {
    await (button === 0 ? api.markRead([messageId]) : api.trash(messageId));
  } catch (error) {
    await notify("error", { title: t("extName"), message: errorText(error) });
  }
  check();
});

schedule();
