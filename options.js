import { CLIENT_ID, requestToken, revoke } from "./lib/auth.js";
import { gmail } from "./lib/gmail.js";
import { SOUNDS } from "./lib/sounds.js";
import {
  forgetAccount, getAccounts, getClient, getSession, getSettings, saveAccount, saveClient, saveSettings, setSession,
} from "./lib/store.js";
import { el, errorText, iconButton, t, translatePage } from "./lib/ui.js";

const $ = (id) => document.getElementById(id);
const wanted = decodeURIComponent(location.hash.slice(1));

function say(text, failed = false) {
  $("message").textContent = text;
  $("message").classList.toggle("error", failed);
  $("message").hidden = false;
}

// Opens Google's sign-in window. The address is the one Google reports, not a typed one.
async function connect(clientId, email) {
  say(t("connecting"));
  try {
    const token = await requestToken({ clientId, email }, true);
    const { emailAddress } = await gmail({}, { token: async () => token.value }).profile();
    if (email && email !== emailAddress) throw { code: "otherAccount" };
    await setSession(`token:${emailAddress}`, token);
    await setSession(`state:${emailAddress}`);
    await saveAccount({ email: emailAddress, clientId });
    await chrome.runtime.sendMessage({ type: "check" });
    say(t("connected", emailAddress));
  } catch (error) {
    // Adding another account was refused: it probably needs a project of its own.
    if (!email && error.code === "denied") showSetup();
    // Right after authorizing, "expired" would be misleading: the token was refused.
    say(errorText(error.code === "expired" ? "oauth" : error), true);
  }
  await drawAccounts();
}

// The setup is on the page only while it is needed.
function showSetup() {
  $("client").value = "";
  $("setup").hidden = false;
  $("setup").open = true;
}

// One click once the Google project is known; before that, shows how to create it.
async function addAccount() {
  const client = await getClient();
  if (client) return connect(client);
  showSetup();
  say(t("setupFirst"));
}

async function refresh() {
  await chrome.runtime.sendMessage({ type: "check" });
  await drawAccounts();
}

async function disconnect(account) {
  if (!confirm(t("confirmRemove", account.email))) return;
  const revoked = await revoke(account);
  await forgetAccount(account.email);
  say(t(revoked ? "removed" : "removedNotRevoked", account.email), !revoked);
  await drawAccounts();
}

const statusText = ({ error, unread }) => (error ? errorText(error) : t("unreadCount", unread));

async function drawAccounts() {
  const accounts = await getAccounts();
  $("setup").hidden = accounts.length > 0 && !$("setup").open;
  const states = await Promise.all(accounts.map(({ email }) => getSession(`state:${email}`)));
  $("accounts").replaceChildren(
    ...accounts.map((account, index) =>
      el(
        "li",
        { className: account.email === wanted ? "wanted" : "" },
        el(
          "div",
          { className: "line" },
          el("strong", {}, account.email),
          el("button", { type: "button", className: "plain", onclick: () => connect(account.clientId, account.email) }, t("reconnect")),
          el("button", { type: "button", className: "plain", onclick: () => disconnect(account) }, t("remove")),
        ),
        states[index] && el("p", { className: states[index].error ? "error" : "muted" }, statusText(states[index])),
        el(
          "label",
          { className: "check" },
          el("input", {
            type: "checkbox",
            checked: account.primaryOnly,
            onchange: (event) => saveAccount({ email: account.email, primaryOnly: event.target.checked }),
          }),
          t("primaryOnly"),
        ),
      ),
    ),
  );
}

async function start() {
  translatePage();
  $("redirect").value = chrome.identity.getRedirectURL();
  $("copy").onclick = async () => {
    await navigator.clipboard.writeText($("redirect").value);
    say(t("copied"));
  };
  $("client").value = await getClient();
  $("add").before(iconButton("refresh", t("refresh"), refresh));
  $("add").onclick = addAccount;
  $("project").onsubmit = async (event) => {
    event.preventDefault();
    const client = $("client").value.trim();
    if (!CLIENT_ID.test(client)) return say(t("badClient"), true);
    await saveClient(client);
    $("setup").open = false;
    await connect(client);
  };

  const settings = await getSettings();
  const pace = (n) => (n === 0 ? t("live") : n < 1 ? t("seconds", n * 60) : t("minutes", n));
  $("every").append(...[0, 0.5, 1, 2, 5, 15, 30, 60].map((n) => el("option", { value: n }, pace(n))));
  $("every").value = settings.every;
  $("every").onchange = (event) => saveSettings({ every: Number(event.target.value) });
  for (const id of ["sound", "markReadOnOpen", "showImages"]) {
    $(id).checked = settings[id];
    $(id).onchange = (event) => saveSettings({ [id]: event.target.checked });
  }
  const showHint = () => {
    $("systemHint").hidden = !["text", "rich"].includes($("notice").value);
    $("sample").disabled = $("notice").value === "off";
  };
  $("notice").value = settings.notice;
  $("notice").onchange = () => (saveSettings({ notice: $("notice").value }), showHint());
  $("sample").onclick = () => chrome.runtime.sendMessage({ type: "sample", style: $("notice").value });
  showHint();
  const listen = () => chrome.runtime.sendMessage({ type: "sound", tone: $("tone").value });
  const groups = Object.groupBy(Object.keys(SOUNDS), (name) => SOUNDS[name].group);
  for (const [group, names] of Object.entries(groups)) {
    const options = names.map((name) => el("option", { value: name, selected: name === settings.tone }, t(`sound_${name}`)));
    $("tone").append(el("optgroup", { label: t(`sounds_${group}`) }, ...options));
  }
  $("tone").onchange = () => {
    saveSettings({ tone: $("tone").value });
    listen();
  };
  $("test").onclick = listen;
  await drawAccounts();
}

start();
