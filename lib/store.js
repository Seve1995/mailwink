// Preferences and account addresses live in storage.local (on disk).
// Tokens, counters, the latest lists and reply drafts live in storage.session (memory only,
// cleared when the browser closes).

export const DEFAULTS = {
  every: 0, // minutes between checks; 0 means live, every few seconds
  notice: "rich", // "off", "text" or "rich" system notifications, or the extension's own "window"
  sound: true,
  tone: "chime", // one of lib/sounds.js
  markReadOnOpen: true,
  showImages: true, // load the remote images of an opened message
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULTS, ...settings };
}

export async function saveSettings(change) {
  await chrome.storage.local.set({ settings: { ...(await getSettings()), ...change } });
}

export async function getAccounts() {
  const { accounts } = await chrome.storage.local.get("accounts");
  return accounts ?? [];
}

// The OAuth client ID for the next account: the one entered last, or the one
// already in use. Empty until the Google setup is done.
export async function getClient() {
  const { client } = await chrome.storage.local.get("client");
  return client || (await getAccounts()).at(-1)?.clientId || "";
}

export async function saveClient(client) {
  await chrome.storage.local.set({ client });
}

export async function saveAccount(account) {
  const accounts = await getAccounts();
  const index = accounts.findIndex((a) => a.email === account.email);
  if (index < 0) accounts.push({ primaryOnly: false, ...account });
  else accounts[index] = { ...accounts[index], ...account };
  await chrome.storage.local.set({ accounts });
}

export async function forgetAccount(email) {
  const accounts = (await getAccounts()).filter((a) => a.email !== email);
  await chrome.storage.local.set({ accounts });
  const session = await chrome.storage.session.get(null);
  await chrome.storage.session.remove(
    Object.keys(session).filter(
      (key) => key === `token:${email}` || key === `state:${email}` || key.startsWith(`draft:${email}:`) || key.startsWith(`list:${email}:`),
    ),
  );
}

export async function getSession(key) {
  return (await chrome.storage.session.get(key))[key];
}

export async function setSession(key, value) {
  if (value === undefined) await chrome.storage.session.remove(key);
  else await chrome.storage.session.set({ [key]: value });
}
