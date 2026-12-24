import { MailError, getToken } from "./auth.js";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/";
const LIST_HEADERS = ["From", "Subject"];
export const PAGE_SIZE = 20;
const COUNT_LIMIT = 500;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function errorCode(response) {
  if (response.status === 404) return "notFound";
  if (response.status === 429 || response.status >= 500) return "busy";
  if (response.status !== 403) return "unknown";
  const { error } = await response.json().catch(() => ({}));
  const reasons = [
    ...(error?.errors ?? []).map((e) => e.reason),
    ...(error?.details ?? []).map((e) => e.reason),
  ].join(" ");
  if (/accessNotConfigured|SERVICE_DISABLED/.test(reasons)) return "apiDisabled";
  if (/insufficient|SCOPE/i.test(reasons)) return "scope";
  if (/limit/i.test(reasons)) return "busy";
  return "unknown";
}

// Runs `task` on every item, a few at a time, keeping the order.
export async function mapLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function gmail(account, { token = (rejected) => getToken(account, rejected), retryDelay = 1000 } = {}) {
  async function send(path, { method = "GET", query = {}, body } = {}, value) {
    const url = new URL(path, BASE);
    for (const [name, content] of Object.entries(query)) {
      for (const item of [content].flat()) if (item !== undefined) url.searchParams.append(name, item);
    }
    try {
      return await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${value}`,
          ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
        cache: "no-store", // keep message data out of the browser's disk cache
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new MailError("offline");
    }
  }

  async function call(path, options = {}) {
    let value = await token();
    let response = await send(path, options, value);
    if (response.status === 401) {
      value = await token(value);
      response = await send(path, options, value);
      if (response.status === 401) throw new MailError("expired");
    }
    if (!response.ok) {
      let code = await errorCode(response);
      // Only reads are repeated: repeating a send could deliver it twice.
      if (code === "busy" && (options.method ?? "GET") === "GET") {
        await wait(retryDelay);
        response = await send(path, options, value);
        if (!response.ok) code = await errorCode(response);
      }
      if (!response.ok) throw new MailError(code);
    }
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  }

  const labels = (unreadOnly) => [
    "INBOX",
    ...(unreadOnly ? ["UNREAD"] : []),
    ...(account.primaryOnly ? ["CATEGORY_PERSONAL"] : []),
  ];

  const api = {
    profile: () => call("profile"),

    async unreadCount() {
      if (!account.primaryOnly) return (await call("labels/INBOX")).messagesUnread ?? 0;
      const { messages = [] } = await call("messages", {
        query: { labelIds: labels(true), maxResults: COUNT_LIMIT, fields: "messages/id" },
      });
      return messages.length;
    },

    // Sender, subject, preview and labels: never the body. Null if it no longer exists.
    async summary(id) {
      try {
        return await call(`messages/${encodeURIComponent(id)}`, {
          query: {
            format: "metadata",
            metadataHeaders: LIST_HEADERS,
            fields: "id,threadId,labelIds,snippet,internalDate,payload/headers",
          },
        });
      } catch (error) {
        if (error.code === "notFound") return null;
        throw error;
      }
    },

    // `known` holds summaries fetched earlier. Of those only the labels can have
    // changed, and two lists of IDs tell which ones are unread or starred.
    async list({ unreadOnly = true, pageToken, known = new Map() } = {}) {
      const ids = (labelIds, maxResults) => call("messages", { query: { labelIds, maxResults, pageToken } });
      const marked = async (labelIds) =>
        new Set(known.size ? ((await ids(labelIds, COUNT_LIMIT)).messages ?? []).map(({ id }) => id) : []);
      const [page, unread, starred] = await Promise.all([
        ids(labels(unreadOnly), PAGE_SIZE),
        unreadOnly ? null : marked(labels(true)),
        marked([...labels(unreadOnly), "STARRED"]),
      ]);
      const messages = await mapLimited(page.messages ?? [], 10, ({ id }) => {
        const message = known.get(id);
        if (!message) return api.summary(id);
        const labelIds = (message.labelIds ?? []).filter((label) => label !== "UNREAD" && label !== "STARRED");
        if (!unread || unread.has(id)) labelIds.push("UNREAD");
        if (starred.has(id)) labelIds.push("STARRED");
        return { ...message, labelIds };
      });
      return { messages: messages.filter(Boolean), nextPageToken: page.nextPageToken };
    },

    read: (id) => call(`messages/${encodeURIComponent(id)}`, { query: { format: "full" } }),

    attachment: (id, attachmentId) =>
      call(`messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`),

    // What happened after `startHistoryId`: the unread messages that reached the
    // inbox, and whether anything at all changed.
    async arrivals(startHistoryId) {
      const found = new Map();
      let changed = false;
      let historyId = startHistoryId;
      let pageToken;
      do {
        const page = await call("history", {
          query: { startHistoryId, pageToken },
        });
        for (const { messagesAdded = [] } of page.history ?? []) {
          changed = true;
          for (const { message } of messagesAdded) {
            if (labels(true).every((label) => message.labelIds?.includes(label))) found.set(message.id, message);
          }
        }
        historyId = page.historyId ?? historyId;
        pageToken = page.nextPageToken;
      } while (pageToken);
      return { ids: [...found.keys()], historyId, changed };
    },

    modify: (id, add, remove) =>
      call(`messages/${encodeURIComponent(id)}/modify`, {
        method: "POST",
        body: { addLabelIds: add, removeLabelIds: remove },
      }),
    markRead: (ids) =>
      call("messages/batchModify", { method: "POST", body: { ids, removeLabelIds: ["UNREAD"] } }),
    markUnread: (ids) =>
      call("messages/batchModify", { method: "POST", body: { ids, addLabelIds: ["UNREAD"] } }),
    archive: (id) => api.modify(id, [], ["INBOX"]),
    unarchive: (id) => api.modify(id, ["INBOX"], []),
    star: (id, on) => (on ? api.modify(id, ["STARRED"], []) : api.modify(id, [], ["STARRED"])),
    spam: (id) => api.modify(id, ["SPAM"], ["INBOX"]),
    unspam: (id) => api.modify(id, ["INBOX"], ["SPAM"]),
    trash: (id) => call(`messages/${encodeURIComponent(id)}/trash`, { method: "POST" }),
    async untrash(id) {
      await call(`messages/${encodeURIComponent(id)}/untrash`, { method: "POST" });
      await api.modify(id, ["INBOX"], []);
    },
    async reply(raw, threadId) {
      try {
        return await call("messages/send", { method: "POST", body: { raw, threadId } });
      } catch (error) {
        // If the connection drops midway, Gmail may or may not have sent it.
        throw error.code === "offline" ? new MailError("uncertain") : error;
      }
    },
  };
  return api;
}
