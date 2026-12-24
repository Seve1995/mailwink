import { badge, checkAccount } from "./lib/check.js";
import { gmail } from "./lib/gmail.js";
import { sender, header } from "./lib/mime.js";
import { getAccounts, getSession, getSettings, setSession } from "./lib/store.js";
import { errorText, t } from "./lib/ui.js";

const ALARM = "check";
let queue = Promise.resolve();

async function schedule() {
  const { interval } = await getSettings();
  const alarm = await chrome.alarms.get(ALARM);
  if (alarm?.periodInMinutes !== interval) await chrome.alarms.create(ALARM, { periodInMinutes: interval });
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

async function playSound() {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["AUDIO_PLAYBACK"],
      justification: "Play a short sound when a message arrives",
    });
  }
  await chrome.runtime.sendMessage({ type: "chime" });
}

async function announce(account, api, ids, several) {
  const messages = (await Promise.all(ids.slice(-3).map((id) => api.summary(id)))).filter(Boolean);
  if (!messages.length) return;
  const subject = (message) => header(message.payload, "Subject") || t("noSubject");
  const single = ids.length === 1;
  await chrome.notifications.create(`mail|${account.email}|${single ? ids[0] : ""}`, {
    type: "basic",
    iconUrl: "icons/128.png",
    title: single ? sender(messages[0]).name : t("newMessages", ids.length),
    message: single
      ? subject(messages[0])
      : messages.map((message) => `${sender(message).name}: ${subject(message)}`).join("\n"),
    ...(several && { contextMessage: account.email }),
    silent: true, // the extension plays its own sound, if enabled
  });
}

async function checkAll() {
  const [accounts, settings] = await Promise.all([getAccounts(), getSettings()]);
  let news = false;
  const states = await Promise.all(
    accounts.map(async (account) => {
      const api = gmail(account);
      const key = `state:${account.email}`;
      const { state, arrivals } = await checkAccount(api, await getSession(key));
      await setSession(key, state);
      if (arrivals.length) {
        news = true;
        if (settings.notify) await announce(account, api, arrivals, accounts.length > 1).catch(() => {});
      }
      return state;
    }),
  );
  await showBadge(accounts, states);
  if (news && settings.sound) await playSound().catch(() => {});
}

// Checks never overlap, so a message is announced only once.
function check() {
  queue = queue.then(checkAll).catch(() => {});
  return queue;
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.runtime.openOptionsPage();
  check();
});
chrome.runtime.onStartup.addListener(check);
chrome.alarms.onAlarm.addListener(check);
chrome.storage.local.onChanged.addListener((changes) => {
  if (changes.settings) schedule();
  if (changes.accounts) check();
});
chrome.runtime.onMessage.addListener((message, _from, respond) => {
  if (message.type === "check") check().then(respond);
  else if (message.type === "sound") playSound().then(respond, respond);
  else return false;
  return true;
});
chrome.notifications.onClicked.addListener(async (id) => {
  const [kind, email, messageId] = id.split("|");
  if (kind !== "mail") return;
  chrome.notifications.clear(id);
  await setSession("open", { email, messageId });
  try {
    await chrome.action.openPopup();
  } catch {
    await chrome.windows.create({ url: "popup.html", type: "popup", width: 460, height: 640 });
  }
});

schedule();
