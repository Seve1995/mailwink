import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import test, { beforeEach } from "node:test";
import { fakeGmail } from "./fake-gmail.mjs";
import { CLIENT_ID, SCOPE, authUrl, getToken, parseRedirect, revoke } from "../lib/auth.js";
import { badge, checkAccount } from "../lib/check.js";
import { gmail } from "../lib/gmail.js";
import { knownMessages, prepareLists, savedList } from "../lib/lists.js";
import { buildReply, decodeBody, header, parseAddresses, readBody, repliesElsewhere, replyRecipients } from "../lib/mime.js";
import { SOUNDS } from "../lib/sounds.js";
import { DEFAULTS, forgetAccount, getAccounts, getClient, saveAccount, saveClient, setSession } from "../lib/store.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const account = { email: "anna@example.com", clientId: "1-a.apps.googleusercontent.com" };
let box, api, disk, memory, network, silentRequests;

function area(data) {
  return {
    get: async (key) => (key === null ? { ...data } : key in data ? { [key]: structuredClone(data[key]) } : {}),
    set: async (values) => void Object.assign(data, structuredClone(values)),
    remove: async (keys) => [keys].flat().forEach((key) => delete data[key]),
  };
}

beforeEach(() => {
  box = fakeGmail();
  disk = {};
  memory = {};
  network = [];
  silentRequests = 0;
  globalThis.chrome = {
    storage: { local: area(disk), session: area(memory) },
    identity: {
      getRedirectURL: () => "https://abc.chromiumapp.org/",
      launchWebAuthFlow: async ({ url }) => {
        silentRequests++;
        return box.authorize(url);
      },
    },
  };
  globalThis.fetch = async (url, { method = "GET", headers, body, cache, credentials }) => {
    network.push({ url: String(url), cache, credentials });
    if (box.offline) throw new TypeError("Failed to fetch");
    if (String(url).startsWith("https://oauth2.googleapis.com/")) return new Response(null, { status: 200 });
    const { status, json } = box.api(method, url, headers.Authorization, body && JSON.parse(body));
    return new Response(json ? JSON.stringify(json) : null, { status });
  };
  api = gmail(account, { retryDelay: 1 });
});

const labels = (id) => box.messages.get(id).labelIds;
const rejects = (promise, code) => assert.rejects(promise, { code });

// ---- Count and list ----

test("counts unread messages in the inbox", async () => {
  box.add({ id: "a" });
  box.add({ id: "b" });
  assert.equal(await api.unreadCount(), 2);
  await api.markRead(["a"]);
  assert.equal(await api.unreadCount(), 1);
});

test("the Primary option limits count, list and arrivals", async () => {
  box.add({ id: "main", labels: ["CATEGORY_PERSONAL"] });
  box.add({ id: "ad", labels: ["CATEGORY_PROMOTIONS"] });
  const primary = gmail({ ...account, primaryOnly: true });
  assert.equal(await primary.unreadCount(), 1);
  assert.deepEqual((await primary.list()).messages.map((m) => m.id), ["main"]);
  assert.deepEqual((await primary.arrivals("100")).ids, ["main"]);
});

test("lists newest first, in pages, unread only or all", async () => {
  for (let i = 0; i < 25; i++) box.add({ id: `m${i}` });
  const first = await api.list();
  assert.equal(first.messages.length, 20);
  assert.equal(first.messages[0].id, "m24");
  const second = await api.list({ pageToken: first.nextPageToken });
  assert.deepEqual(second.messages.map((m) => m.id), ["m4", "m3", "m2", "m1", "m0"]);
  assert.equal(second.nextPageToken, undefined);
  await api.markRead(["m24"]);
  assert.equal((await api.list()).messages[0].id, "m23");
  assert.equal((await api.list({ unreadOnly: false })).messages[0].id, "m24");
});

test("a known list needs only lists of IDs, and still shows the right labels", async () => {
  for (let i = 0; i < 25; i++) box.add({ id: `m${i}` });
  await saveAccount(account);
  await prepareLists(account, api);
  await api.markRead(["m24"]);
  await api.star("m23", true);
  box.add({ id: "new" });
  const known = await knownMessages(account);
  for (const unreadOnly of [true, false]) {
    box.calls.length = 0;
    const quick = await api.list({ unreadOnly, known });
    assert.equal(box.calls.filter((c) => /messages\/./.test(c)).length, 1, "only the new message is fetched");
    const plain = await api.list({ unreadOnly });
    const look = ({ messages, nextPageToken }) => [messages.map((m) => [m.id, m.snippet, m.labelIds.toSorted()]), nextPageToken];
    assert.deepEqual(look(quick), look(plain));
  }
});

test("lists stay in memory, follow the Primary option and go with the account", async () => {
  box.add({ id: "a", text: "SEGRETO" });
  await saveAccount(account);
  await prepareLists(account, api);
  assert.equal((await savedList(account, true)).length, 1);
  assert.equal(await savedList({ ...account, primaryOnly: true }, true), undefined);
  assert.doesNotMatch(JSON.stringify(disk), /SEGRETO/);
  assert.doesNotMatch(JSON.stringify(memory), /"parts"|"body"/);
  await forgetAccount(account.email);
  await prepareLists(account, api);
  assert.deepEqual(Object.keys(memory).filter((key) => key.startsWith("list:")), []);
});

test("a message deleted while listing is skipped", async () => {
  box.add({ id: "a" });
  assert.equal(await api.summary("gone"), null);
});

// ---- Actions ----

test("delete moves to the trash and can be undone", async () => {
  box.add({ id: "a" });
  await api.trash("a");
  assert.ok(labels("a").includes("TRASH") && !labels("a").includes("INBOX"));
  await api.untrash("a");
  assert.ok(!labels("a").includes("TRASH") && labels("a").includes("INBOX"));
});

test("the code has no permanent deletion", () => {
  const code = ["popup.js", "notice.js", "background.js", "options.js", ...readdirSync(new URL("../lib", import.meta.url)).map((f) => `lib/${f}`)];
  for (const file of code) assert.doesNotMatch(read(file), /batchDelete|["'`]DELETE["'`]/, file);
});

test("archive, spam, star and read state", async () => {
  box.add({ id: "a" });
  await api.archive("a");
  assert.ok(!labels("a").includes("INBOX"));
  await api.unarchive("a");
  await api.spam("a");
  assert.ok(labels("a").includes("SPAM") && !labels("a").includes("INBOX"));
  await api.unspam("a");
  assert.ok(!labels("a").includes("SPAM") && labels("a").includes("INBOX"));
  await api.star("a", true);
  assert.ok(labels("a").includes("STARRED"));
  await api.star("a", false);
  await api.markRead(["a"]);
  assert.deepEqual(labels("a"), ["INBOX"]);
  await api.markUnread(["a"]);
  assert.ok(labels("a").includes("UNREAD"));
});

// ---- Errors and session ----

test("network and server errors have their own codes", async () => {
  await api.profile();
  box.offline = true;
  await rejects(api.unreadCount(), "offline");
  await rejects(api.reply("x", "t"), "uncertain");
  box.offline = false;
  for (const [status, reason, code] of [
    [503, "", "busy"],
    [429, "", "busy"],
    [403, "userRateLimitExceeded", "busy"],
    [403, "accessNotConfigured", "apiDisabled"],
    [403, "insufficientPermissions", "scope"],
    [400, "", "unknown"],
  ]) {
    box.fail = { status, reason };
    await rejects(api.unreadCount(), code);
  }
});

test("a busy read is repeated once, a send never is", async () => {
  await api.profile();
  box.fail = { status: 503 };
  box.calls = [];
  await rejects(api.unreadCount(), "busy");
  await rejects(api.reply("x", "t"), "busy");
  assert.deepEqual(box.calls, ["GET labels/INBOX", "GET labels/INBOX", "POST messages/send"]);
});

test("an expired token is renewed silently, once for simultaneous requests", async () => {
  await api.profile();
  assert.equal(silentRequests, 1);
  box.token = "replaced"; // Google stops accepting the old one
  await Promise.all([api.profile(), api.unreadCount()]);
  assert.equal(silentRequests, 2);
  memory[`token:${account.email}`].expires = Date.now();
  await getToken(account);
  assert.equal(silentRequests, 3);
});

test("a closed Google session is reported as expired and retried only later", async () => {
  box.signedIn = false;
  const now = Date.now();
  const { state } = await checkAccount(api, { unread: 4, historyId: "100" }, now);
  assert.equal(state.error, "expired");
  assert.equal(state.unread, 4);
  await checkAccount(api, state, now + 60_000);
  assert.equal(silentRequests, 1);
  box.signedIn = true;
  assert.equal((await checkAccount(api, state, now + 16 * 60_000)).state.error, undefined);
});

test("a silent renewal that answers for another account is refused", async () => {
  const other = fakeGmail("altro@example.com");
  chrome.identity.launchWebAuthFlow = async ({ url }) => other.authorize(url);
  const mine = box;
  box = other;
  await rejects(api.unreadCount(), "expired");
  await rejects(api.trash("a"), "expired");
  assert.equal(await revoke(account), false);
  assert.deepEqual([...new Set(other.calls)], ["GET profile"]);
  assert.deepEqual(memory, {});
  box = mine;
});

test("offline while renewing is not mistaken for an expired session", async () => {
  chrome.identity.launchWebAuthFlow = async () => {
    throw new Error("Authorization page could not be loaded.");
  };
  await rejects(api.profile(), "offline");
});

test("authorization answers are checked", () => {
  const url = (values) => `https://abc.chromiumapp.org/#${new URLSearchParams({ state: "s", ...values })}`;
  const good = { access_token: "x", expires_in: "3600", scope: SCOPE };
  assert.deepEqual(parseRedirect(url(good), "s", 0), { value: "x", expires: 3_600_000 });
  for (const [values, code] of [
    [{ ...good, state: "other" }, "oauth"],
    [{ ...good, scope: "openid" }, "scope"],
    [{ error: "access_denied" }, "denied"],
    [{ error: "interaction_required" }, "expired"],
    [{ error: "server_error" }, "oauth"],
  ]) {
    assert.throws(() => parseRedirect(url(values), "s"), { code });
  }
  const silent = new URL(authUrl({ ...account, redirectUri: "https://abc.chromiumapp.org/", state: "s" }));
  assert.equal(silent.searchParams.get("scope"), SCOPE);
  assert.equal(silent.searchParams.get("prompt"), "none");
  assert.match("123-abc.apps.googleusercontent.com", CLIENT_ID);
  assert.doesNotMatch("GOCSPX-secret", CLIENT_ID);
});

// ---- New messages ----

test("only messages that arrive after the first check are announced", async () => {
  box.add({ id: "old" });
  let { state, arrivals } = await checkAccount(api);
  assert.deepEqual([state.unread, arrivals], [1, []]);
  box.add({ id: "new" });
  ({ state, arrivals } = await checkAccount(api, state));
  assert.deepEqual([state.unread, arrivals], [2, ["new"]]);
  await api.markRead(["old"]);
  await api.markUnread(["old"]);
  ({ state, arrivals } = await checkAccount(api, state));
  assert.deepEqual(arrivals, []);
});

test("when nothing changed one small request is enough, and changes made elsewhere are counted", async () => {
  box.add({ id: "a" });
  const now = Date.now();
  let { state } = await checkAccount(api, {}, now);
  box.calls = [];
  ({ state } = await checkAccount(api, state, now + 5_000));
  assert.deepEqual([box.calls, state.unread], [["GET history"], 1]);
  await api.markRead(["a"]); // as if read in Gmail
  ({ state } = await checkAccount(api, state, now + 10_000));
  assert.equal(state.unread, 0);
  box.calls = [];
  await checkAccount(api, state, now + 10 * 60_000);
  assert.deepEqual(box.calls, ["GET history", "GET labels/INBOX"]);
});

test("mail that arrives while offline is announced afterwards", async () => {
  let { state } = await checkAccount(api);
  box.offline = true;
  box.add({ id: "new" });
  ({ state } = await checkAccount(api, state));
  assert.equal(state.error, "offline");
  box.offline = false;
  assert.deepEqual((await checkAccount(api, state)).arrivals, ["new"]);
});

test("a point in time Gmail no longer keeps starts again quietly", async () => {
  box.add({ id: "a" });
  const { state, arrivals } = await checkAccount(api, { unread: 0, historyId: "1" });
  assert.deepEqual([state.historyId, state.error, arrivals], ["101", undefined, []]);
});

test("the badge adds accounts up and shows trouble", () => {
  assert.deepEqual(badge([{ unread: 2 }, { unread: 3 }]), { text: "5", failed: false });
  assert.deepEqual(badge([{ unread: 0 }]), { text: "", failed: false });
  assert.deepEqual(badge([{ unread: 1200 }]), { text: "999+", failed: false });
  assert.deepEqual(badge([{ error: "expired" }]), { text: "!", failed: true });
  assert.deepEqual(badge([{ unread: 7, error: "offline" }]), { text: "7", failed: true });
  assert.deepEqual(badge([]), { text: "", failed: false });
});

// ---- Reading and replying ----

test("addresses with commas, quotes and misleading names", () => {
  assert.deepEqual(parseAddresses('"Rossi, \\"Anna\\"" <anna@x.it>, b@y.it'), [
    { name: 'Rossi, "Anna"', email: "anna@x.it" },
    { name: "b@y.it", email: "b@y.it" },
  ]);
  assert.deepEqual(parseAddresses('"bank@bank.com" <thief@evil.example>')[0].email, "thief@evil.example");
  assert.deepEqual(parseAddresses("undisclosed-recipients:;"), []);
});

test("disguised names lose their hidden characters, and redirected replies are noticed", async () => {
  box.add({ id: "a", from: "Banca\u202e\u200b <info@banca.example>", headers: [{ name: "Reply-To", value: "thief@evil.example" }] });
  box.add({ id: "b", from: "Anna <Anna@x.it>", headers: [{ name: "Reply-To", value: "anna@x.it" }] });
  const [a, b] = [await api.read("a"), await api.read("b")];
  assert.equal(header(a.payload, "From"), "Banca <info@banca.example>");
  assert.deepEqual([repliesElsewhere(a), repliesElsewhere(b)], [true, false]);
  const { attachments } = await readBody({ mimeType: "application/pdf", filename: "conto\u202efdp.exe" });
  assert.deepEqual(attachments, ["contofdp.exe"]);
});

test("picks HTML over plain text and names attachments", async () => {
  const data = (text) => ({ data: Buffer.from(text).toString("base64url") });
  const payload = {
    mimeType: "multipart/mixed",
    parts: [
      {
        mimeType: "multipart/alternative",
        parts: [
          { mimeType: "text/plain", body: data("plain") },
          { mimeType: "multipart/related", parts: [{ mimeType: "text/html", body: { attachmentId: "big" } }] },
        ],
      },
      { mimeType: "application/pdf", filename: "conto.pdf", body: { attachmentId: "x" } },
      { mimeType: "text/plain", filename: "nota.txt", body: data("no") },
    ],
  };
  const body = await readBody(payload, async (id) => (assert.equal(id, "big"), data("<b>però</b>")));
  assert.deepEqual(body, { blocks: [{ html: true, content: "<b>però</b>" }], attachments: ["conto.pdf", "nota.txt"] });
  assert.equal(decodeBody(Buffer.from("perché", "latin1").toString("base64url"), "iso-8859-1"), "perché");
});

test("a reply goes to the sender, in the same conversation, with safe headers", async () => {
  box.add({
    id: "a",
    subject: "Perché no? Una riga abbastanza lunga da dover essere divisa 🎉",
    headers: [
      { name: "Reply-To", value: "Anna <reply@x.it>" },
      { name: "References", value: "<1@x.it>\r\nBcc: thief@evil.example" },
    ],
  });
  const message = await api.read("a");
  assert.deepEqual(replyRecipients(message), ["reply@x.it"]);
  await api.reply(buildReply(message, "Sì, va bene.\nCiao"), message.threadId);
  const [{ raw, threadId }] = box.sent;
  assert.equal(threadId, "t-a");
  const [head, body] = raw.split("\r\n\r\n");
  assert.match(head, /^To: reply@x\.it\r\n/);
  assert.match(head, /In-Reply-To: <a@example\.com>/);
  assert.match(head, /References: <1@x\.it>\r\n <a@example\.com>/);
  assert.doesNotMatch(head, /Bcc/i);
  assert.ok(head.split("\r\n").every((line) => line.length <= 78));
  const subject = head.match(/Subject: ([\s\S]*?)\r\n(?! )/)[1].replace(/=\?UTF-8\?B\?(.*?)\?=(\r\n )?/g, (_, word) => Buffer.from(word, "base64"));
  assert.equal(subject, "Re: Perché no? Una riga abbastanza lunga da dover essere divisa 🎉");
  assert.equal(Buffer.from(body, "base64").toString(), "Sì, va bene.\r\nCiao");
});

test("the client ID in use serves for the next account, unless a new one is entered", async () => {
  assert.equal(await getClient(), "");
  await saveAccount(account);
  assert.equal(await getClient(), account.clientId);
  await saveClient("2-b.apps.googleusercontent.com");
  assert.equal(await getClient(), "2-b.apps.googleusercontent.com");
});

// ---- Privacy ----

test("no personal client ID or secret is in the code", () => {
  const files = ["manifest.json", "options.js", "options.html", "README.md", "README.it.md"];
  for (const file of [...files, ...readdirSync(new URL("../lib", import.meta.url)).map((f) => `lib/${f}`)]) {
    assert.doesNotMatch(read(file), /\d{6,}-[a-z0-9]{10,}\.apps|GOCSPX-|ya29\./, file);
  }
});

test("nothing about tokens or messages reaches the disk, and only Google is contacted", async () => {
  await saveAccount(account);
  box.add({ id: "a", subject: "SEGRETO", text: "SEGRETO" });
  await checkAccount(api);
  await api.list();
  await api.read("a");
  await setSession(`draft:${account.email}:a`, "bozza");
  assert.deepEqual(disk, { accounts: [{ primaryOnly: false, ...account }] });
  assert.doesNotMatch(JSON.stringify(memory), /SEGRETO/);
  for (const { url, cache, credentials } of network) {
    assert.equal(new URL(url).host, "gmail.googleapis.com");
    assert.deepEqual([cache, credentials], ["no-store", "omit"]);
  }
  assert.equal(await revoke(account), true);
  await forgetAccount(account.email);
  assert.deepEqual([await getAccounts(), memory], [[], {}]);
});

test("no file writes to the console or loads remote code", () => {
  const files = ["background.js", "popup.js", "options.js", "offscreen.js", "notice.js", "popup.html", "options.html", "offscreen.html", "notice.html"];
  for (const file of [...files, ...readdirSync(new URL("../lib", import.meta.url)).map((f) => `lib/${f}`)]) {
    assert.doesNotMatch(read(file), /console\.(log|debug|info|warn|error|dir|table|trace)|innerHTML|\beval\(|<script[^>]+https?:/, file);
  }
});

test("manifest: minimal permissions, fixed ID", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.deepEqual(manifest.permissions, ["alarms", "identity", "notifications", "offscreen", "storage"]);
  assert.deepEqual(manifest.host_permissions, ["https://gmail.googleapis.com/*", "https://oauth2.googleapis.com/*"]);
  const hash = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex");
  const id = [...hash.slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
  assert.ok(read("README.md").includes(`https://${id}.chromiumapp.org/`));
});

test("English and Italian have the same texts, and every text used exists", () => {
  const [en, it] = ["en", "it"].map((l) => JSON.parse(read(`_locales/${l}/messages.json`)));
  assert.deepEqual(Object.keys(it), Object.keys(en));
  for (const key in en) assert.equal("placeholders" in it[key], "placeholders" in en[key], key);
  for (const name in SOUNDS) assert.ok(`sound_${name}` in en && `sounds_${SOUNDS[name].group}` in en, name);
  assert.ok(DEFAULTS.tone in SOUNDS);
  for (const file of ["popup.js", "notice.js", "options.js", "background.js", "options.html", "lib/ui.js"]) {
    for (const [, key] of read(file).matchAll(/(?:\bt\(|data-i18n(?:-label)?=)"([a-zA-Z_]+)"/g)) assert.ok(key in en, `${file}: ${key}`);
  }
});
