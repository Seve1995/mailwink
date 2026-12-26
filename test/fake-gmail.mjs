// A tiny in-memory imitation of the parts of Gmail the extension uses.
const SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const b64 = (text) => Buffer.from(text, "utf8").toString("base64url");

export function fakeGmail(email = "anna@example.com") {
  const box = {
    email,
    messages: new Map(),
    history: [],
    historyId: 100,
    token: null, // the only token accepted now
    issued: 0,
    fail: null, // { status, reason } answered to every API call
    signedIn: true, // whether a silent authorization succeeds
    refused: false, // whether Google refuses the account, as Personal projects do
    grant: SCOPE,
    sent: [],
    calls: [],

    add({ id, from = "Bruno <bruno@example.com>", subject = "Ciao", text = "Testo", html, labels = [], headers = [], announce = true }) {
      const parts = [{ mimeType: "text/plain", headers: [], body: { data: b64(text) } }];
      if (html) parts.push({ mimeType: "text/html", headers: [], body: { data: b64(html) } });
      box.messages.set(id, {
        id,
        threadId: `t-${id}`,
        labelIds: ["INBOX", "UNREAD", ...labels],
        snippet: text.replace(/&/g, "&amp;").slice(0, 200),
        internalDate: String(Date.now() + box.messages.size),
        payload: {
          mimeType: "multipart/alternative",
          headers: [
            { name: "From", value: from },
            { name: "To", value: email },
            { name: "Subject", value: subject },
            { name: "Message-ID", value: `<${id}@example.com>` },
            ...headers,
          ],
          parts,
        },
      });
      box.historyId++;
      if (announce) box.history.push({ at: box.historyId, id });
    },

    // Google's consent page: answers with the address to redirect to.
    authorize(url) {
      const query = new URL(url).searchParams;
      const answer = new URLSearchParams({ state: query.get("state") });
      if (query.get("prompt") === "none" && !box.signedIn) answer.set("error", "login_required");
      else if (box.refused) answer.set("error", "access_denied");
      else {
        box.token = `token-${email}-${++box.issued}`;
        answer.set("access_token", box.token);
        answer.set("expires_in", "3599");
        answer.set("scope", box.grant);
      }
      return `${query.get("redirect_uri")}#${answer}`;
    },

    api(method, url, authorization, body) {
      const { pathname, searchParams: query } = new URL(url);
      const path = pathname.replace("/gmail/v1/users/me/", "");
      box.calls.push(`${method} ${path}`);
      if (authorization !== `Bearer ${box.token}`) return { status: 401, json: {} };
      if (box.fail) {
        return { status: box.fail.status, json: { error: { errors: [{ reason: box.fail.reason }] } } };
      }
      const ok = (json = {}) => ({ status: 200, json });
      const newest = [...box.messages.values()].reverse();
      const change = (message, { addLabelIds = [], removeLabelIds = [] }) => {
        message.labelIds = [...new Set([...message.labelIds, ...addLabelIds])].filter((l) => !removeLabelIds.includes(l));
        box.history.push({ at: ++box.historyId, id: message.id, labelsOnly: true });
      };

      if (path === "profile") return ok({ emailAddress: email, historyId: String(box.historyId) });
      if (path === "labels/INBOX") {
        const unread = newest.filter((m) => ["INBOX", "UNREAD"].every((l) => m.labelIds.includes(l)));
        return ok({ messagesUnread: unread.length });
      }
      if (path === "history") {
        const start = Number(query.get("startHistoryId"));
        if (start < 100) return { status: 404, json: {} };
        const history = box.history
          .filter((h) => h.at > start)
          .map(({ id, labelsOnly }) => {
            const entry = [{ message: { id, labelIds: box.messages.get(id)?.labelIds ?? [] } }];
            return labelsOnly ? { labelsAdded: entry } : { messagesAdded: entry };
          });
        return ok({ history, historyId: String(box.historyId) });
      }
      if (path === "messages") {
        const labels = query.getAll("labelIds");
        const all = newest.filter((m) => labels.every((l) => m.labelIds.includes(l)));
        const start = Number(query.get("pageToken") ?? 0);
        const end = start + Number(query.get("maxResults"));
        return ok({
          messages: all.slice(start, end).map(({ id }) => ({ id })),
          ...(end < all.length && { nextPageToken: String(end) }),
        });
      }
      if (path === "messages/batchModify") {
        for (const id of body.ids) change(box.messages.get(id), body);
        return { status: 204 };
      }
      if (path === "messages/send") {
        box.sent.push({ threadId: body.threadId, raw: Buffer.from(body.raw, "base64url").toString() });
        return ok({ id: "sent" });
      }
      const [, id, action] = path.split("/");
      const message = box.messages.get(id);
      if (!message) return { status: 404, json: {} };
      if (action === "modify") change(message, body);
      if (action === "trash") change(message, { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] });
      if (action === "untrash") change(message, { removeLabelIds: ["TRASH"] });
      return ok(message);
    },
  };
  return box;
}
