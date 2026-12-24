// The first page of each list, kept in memory (storage.session, never on disk)
// so that the popup can show it at once and refresh it afterwards.
import { getAccounts, getSession, setSession } from "./store.js";

const listKey = (account, unreadOnly) => `list:${account.email}:${unreadOnly ? "unread" : "all"}`;

export async function savedList(account, unreadOnly) {
  const saved = await getSession(listKey(account, unreadOnly));
  return saved && saved.primaryOnly === Boolean(account.primaryOnly) ? saved.messages : undefined;
}

// Only what a row shows: never the text of a message.
const rowOnly = ({ id, threadId, labelIds, snippet, internalDate, payload }) => ({
  id,
  threadId,
  labelIds,
  snippet,
  internalDate,
  payload: { headers: (payload?.headers ?? []).filter(({ name }) => /^(from|subject)$/i.test(name)) },
});

export const saveList = (account, unreadOnly, messages) =>
  setSession(listKey(account, unreadOnly), { primaryOnly: Boolean(account.primaryOnly), messages: messages.map(rowOnly) });

export async function knownMessages(account) {
  const lists = await Promise.all([savedList(account, true), savedList(account, false)]);
  return new Map(lists.flatMap((list) => list ?? []).map((message) => [message.id, message]));
}

// Prepares both lists before the popup is opened.
export async function prepareLists(account, api) {
  const known = await knownMessages(account);
  for (const unreadOnly of [false, true]) {
    const { messages } = await api.list({ unreadOnly, known });
    if (!(await getAccounts()).some(({ email }) => email === account.email)) return; // removed meanwhile
    for (const message of messages) known.set(message.id, message);
    await saveList(account, unreadOnly, messages);
  }
}
