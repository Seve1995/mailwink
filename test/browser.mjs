// Loads the real extension in headless Edge with a throwaway profile. Every
// host name is redirected to a local server that imitates Google, so no real
// account and no Internet site is involved. Needs Edge and openssl.
//   node test/browser.mjs [folder for screenshots]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGmail } from "./fake-gmail.mjs";

const EDGE = process.env.BROWSER ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ID = "dllbolhihmbllelomfcdmelnbpbhehek";
const shots = process.argv[2];
const work = mkdtempSync(join(tmpdir(), "inbox-glance-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const boxes = [fakeGmail("anna@example.com"), fakeGmail("lavoro@example.com")];
let signingIn = boxes[0];
const visited = []; // requests to hosts that are not Google

execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test",
  "-keyout", join(work, "key.pem"), "-out", join(work, "cert.pem")], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
const server = createServer(
  { key: readFileSync(join(work, "key.pem")), cert: readFileSync(join(work, "cert.pem")) },
  async (request, response) => {
    const url = `https://${request.headers.host}${request.url}`;
    const { host } = new URL(url);
    let body = "";
    for await (const chunk of request) body += chunk;
    if (host === "accounts.google.com") {
      const hint = new URL(url).searchParams.get("login_hint");
      const box = boxes.find((b) => b.email === hint) ?? signingIn;
      return response.writeHead(302, { Location: box.authorize(url) }).end();
    }
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (host === "gmail.googleapis.com") {
      if (request.method === "OPTIONS") return response.writeHead(204, cors).end();
      const { authorization } = request.headers;
      const box = boxes.find((b) => `Bearer ${b.token}` === authorization) ?? boxes[0];
      const { status, json } = box.api(request.method, url, authorization, body && JSON.parse(body));
      return response.writeHead(status, { ...cors, "Content-Type": "application/json" }).end(json && JSON.stringify(json));
    }
    if (host === "oauth2.googleapis.com") return response.writeHead(200, cors).end();
    visited.push(url);
    response.writeHead(404).end();
  },
);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const browser = spawn(EDGE, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`,
  `--load-extension=${ROOT}`, `--disable-extensions-except=${ROOT}`, "--lang=it", "--no-first-run",
  "--ignore-certificate-errors", `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}, EXCLUDE 127.0.0.1`,
  "--autoplay-policy=no-user-gesture-required", "about:blank",
], { stdio: "ignore" });

const closed = new Promise((resolve) => browser.once("exit", resolve));

let socket, nextId = 0;
const waiting = new Map();
const problems = [];

async function until(check, what, limit = 8000) {
  const end = Date.now() + limit;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(100);
  }
}

function command(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    waiting.set(++nextId, { resolve, reject });
    socket.send(JSON.stringify({ id: nextId, method, params, sessionId }));
  });
}

const targets = async () => (await command("Target.getTargets")).targetInfos;

async function attach(targetId) {
  const { sessionId } = await command("Target.attachToTarget", { targetId, flatten: true });
  await command("Runtime.enable", {}, sessionId);
  await command("Log.enable", {}, sessionId).catch(() => {});
  const run = async (expression) => {
    const { result, exceptionDetails } = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return {
    run,
    see: (expression, what = expression) => until(() => run(expression), what),
    send: (method, params) => command(method, params, sessionId),
    async shot(name) {
      if (!shots) return;
      const { data } = await command("Page.captureScreenshot", {}, sessionId);
      writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
    },
  };
}

async function open(page, scheme = "light") {
  const { targetId } = await command("Target.createTarget", { url: "about:blank" });
  const tab = await attach(targetId);
  if (page.startsWith("popup")) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 440, height: 580, deviceScaleFactor: 1.5, mobile: false });
  }
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  await tab.send("Page.navigate", { url: `chrome-extension://${ID}/${page}` });
  await tab.see("document.readyState === 'complete' && !!globalThis.chrome?.storage", page);
  return tab;
}

const button = (label) => `document.querySelector('[aria-label="${label}"]')`;
const byText = (text) => `[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)})`;
const shows = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const click = (tab, target) => tab.see(`(() => { const b = ${target}; if (!b || b.disabled) return false; b.click(); return true; })()`, target);

const NASTY = `<!doctype html><head><base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example/refresh">
<link rel="stylesheet" href="https://evil.example/s.css"><style>@import "https://evil.example/i.css";</style></head>
<body background="https://evil.example/body.png" onload="fetch('https://evil.example/onload')">
<p style="color:#b3261e;background:url(https://evil.example/bg.png);position:fixed">Ciao <b>Anna</b>, ecco le foto.</p>
<script>fetch("https://evil.example/script")</script><img src="x" onerror="fetch('https://evil.example/onerror')">
<img src="https://evil.example/photo.png" alt="Foto" width="200"><img src="https://evil.example/track.gif" width="1" height="1">
<svg onload="fetch('https://evil.example/svg')"><script>1</script></svg><iframe src="https://evil.example/frame"></iframe>
<form action="https://evil.example/form"><input name="password"><button>Entra</button></form>
<a href="javascript:alert(1)">cattivo</a> <a href="https://example.org/pagina" onclick="alert(1)">Apri la pagina</a>
<table><tr><td bgcolor="#eeeeee">Tabella</td></tr></table></body>`;

// [text, address, warning expected, address expected]
const LINKS = [
  ["https://www.banca.example/login", "https://evil.example/x", " [→ evil.example]", "https://evil.example/x"],
  ["banca.example", "https://banca.example.evil.test/", " [→ banca.example.evil.test]", "https://banca.example.evil.test/"],
  ["ban\u200bca.example", "https://evil.example/", " [→ evil.example]", "https://evil.example/"],
  ["Accedi", "https://banca.example@evil.example/", "", "https://evil.example/"],
  ["www.banca.example", "https://login.banca.example/", "", "https://login.banca.example/"],
  ["Leggi tutto", "https://example.org/", "", "https://example.org/"],
];

let passed = 0;
async function step(name, task) {
  await task();
  passed++;
  console.log(`ok - ${name}`);
}

try {
  const portFile = join(work, "profile", "DevToolsActivePort");
  await until(() => existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n"), "browser start");
  const [port, path] = readFileSync(portFile, "utf8").split("\n");
  socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      return message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown") problems.push(message.params.exceptionDetails.exception?.description);
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") problems.push(message.params.entry.text);
  };
  await new Promise((resolve) => (socket.onopen = resolve));

  const worker = await attach(
    (await until(async () => (await targets()).find((x) => x.type === "service_worker" && x.url.includes(ID)), "service worker")).targetId,
  );
  let options;

  await step("loads with the fixed ID and opens the options once installed", async () => {
    await until(async () => (await targets()).some((x) => x.url === `chrome-extension://${ID}/options.html`), "options tab");
    options = await open("options.html");
    await options.see(`document.getElementById("redirect").value === "https://${ID}.chromiumapp.org/"`);
    assert.equal(await options.run("document.querySelector('h1').innerText"), "Posta in vista");
  });

  const connect = async (box) => {
    signingIn = box;
    await options.run(`document.getElementById("add").click()`);
    await options.see(shows(`Collegato: ${box.email}`));
  };

  await step("without a Google project, Add account explains the setup", async () => {
    await options.run(`document.getElementById("add").click()`);
    await options.see(`document.getElementById("setup").open && ${shows("Prima del primo account completa")}`);
    await options.shot("setup-light");
  });

  await step("a client secret pasted by mistake is refused", async () => {
    await options.run(`(() => { document.getElementById("client").value = "GOCSPX-abc"; document.getElementById("project").requestSubmit(); })()`);
    await options.see(shows("Questo non è un ID client"));
  });

  await step("connects an account through Google's page and shows the count", async () => {
    boxes[0].add({ id: "foto", from: "Bruno Neri <bruno@example.com>", subject: "Le foto di sabato", text: "Ciao Anna, ecco le foto & un saluto", html: NASTY });
    for (let i = 1; i <= 22; i++) boxes[0].add({ id: `n${i}`, from: `Notiziario ${i} <n${i}@example.org>`, subject: `Numero ${i}`, text: "Le notizie della settimana" });
    await options.run(`(() => { document.getElementById("client").value = "123-abc.apps.googleusercontent.com";
      document.getElementById("project").requestSubmit(); })()`);
    await options.see(shows(`Collegato: ${boxes[0].email}`));
    assert.equal(await options.run(`document.getElementById("setup").open`), false);
    assert.equal(await worker.run("chrome.action.getBadgeText({})"), "23");
  });

  await step("a second account needs only one click, and adds up", async () => {
    boxes[1].add({ id: "riunione", from: "Carla <carla@example.com>", subject: "Riunione", text: "Alle 10" });
    await connect(boxes[1]);
    await until(async () => (await worker.run("chrome.action.getBadgeText({})")) === "24", "badge 24");
    await options.shot("options-light");
  });

  await step("a new message is announced once, with sound", async () => {
    await worker.run(`globalThis.shown = []; const make = chrome.notifications.create.bind(chrome.notifications);
      chrome.notifications.create = (id, o) => (shown.push(o), make(id, o)); 1`);
    boxes[0].add({ id: "nuovo", from: "Dario <dario@example.com>", subject: "Pranzo?", text: "Domani?" });
    await options.run(`chrome.runtime.sendMessage({ type: "check" }).then(() => chrome.runtime.sendMessage({ type: "check" }))`);
    const shown = await worker.run("shown");
    assert.equal(shown.length, 1);
    assert.deepEqual([shown[0].title, shown[0].message, shown[0].silent], ["Dario", "Pranzo?", true]);
    const page = await until(async () => (await targets()).find((x) => x.url.endsWith("offscreen.html")), "sound page");
    const sound = await attach(page.targetId);
    await sound.run(`globalThis.rung = 0; const Real = AudioContext; globalThis.AudioContext = class extends Real {
      constructor() { super(); this.onstatechange = () => { if (this.state === "closed") rung++; }; } }; 1`);
    await options.run(`chrome.runtime.sendMessage({ type: "sound" })`);
    await sound.see("rung === 1", "sound played to the end");
  });

  const popup = await open("popup.html");
  await step("popup lists unread mail and loads more", async () => {
    await popup.see(shows("Pranzo?"));
    assert.equal(await popup.run("document.querySelectorAll('.row').length"), 20);
    await popup.shot("list-light");
    await click(popup, byText("Carica altri"));
    await popup.see("document.querySelectorAll('.row').length === 24");
    await popup.see(shows("ecco le foto & un saluto"));
  });

  await step("delete, archive, spam and undo from the list", async () => {
    const labels = (id) => boxes[0].messages.get(id).labelIds;
    await click(popup, button("Sposta nel cestino"));
    await until(() => labels("nuovo").includes("TRASH"), "trash");
    await click(popup, byText("Annulla"));
    await until(() => !labels("nuovo").includes("TRASH") && labels("nuovo").includes("INBOX"), "undo");
    await popup.see("document.querySelectorAll('.row').length === 20");
    await click(popup, button("Archivia"));
    await until(() => !labels("nuovo").includes("INBOX"), "archive");
    await popup.see(`!${shows("Pranzo?")}`);
    await click(popup, button("Segnala come spam"));
    await until(() => labels("n22").includes("SPAM"), "spam");
    await popup.see(`!${shows("Numero 22")}`);
    await click(popup, button("Aggiungi a Speciali"));
    await until(() => labels("n21").includes("STARRED"), "star");
  });

  await step("opens a message, marks it read, runs and requests nothing", async () => {
    await click(popup, byText("Carica altri"));
    await popup.see(shows("Le foto di sabato"));
    await popup.run(`[...document.querySelectorAll(".open")].find((b) => b.innerText.includes("Le foto di sabato")).click()`);
    await popup.see("!!document.querySelector('iframe')");
    await until(() => !boxes[0].messages.get("foto").labelIds.includes("UNREAD"), "read");
    await sleep(1000);
    const evil = visited.filter((url) => url.includes("evil.example"));
    assert.deepEqual(evil, []);
    const html = await popup.run("document.querySelector('iframe').srcdoc");
    assert.doesNotMatch(html, /<script|onerror|onload|onclick|javascript:|<form|<input|<iframe|<svg|evil\.example|position/i);
    assert.match(html, /Ciao <b>Anna<\/b>/);
    assert.match(html, /href="https:\/\/example\.org\/pagina"[^>]*rel="noopener noreferrer"/);
    assert.equal(await popup.run("document.querySelector('iframe').getAttribute('sandbox')"), "allow-popups allow-popups-to-escape-sandbox");
    await popup.shot("message-light");
  });

  await step("links that name another site show where they really go", async () => {
    const shown = await popup.run(`import("./lib/sanitize.js").then(({ emailDocument }) => {
      const html = ${JSON.stringify(LINKS)}.map(([text, href]) => '<p><a href="' + href + '">' + text + "</a></p>").join("");
      const { source } = emailDocument([{ html: true, content: html }]);
      return [...new DOMParser().parseFromString(source, "text/html").querySelectorAll("p")]
        .map((p) => [p.textContent, p.querySelector("a").getAttribute("href")]);
    })`);
    assert.deepEqual(shown, LINKS.map(([text, , warning, href]) => [text + warning, href]));
  });

  await step("the frame's own policy blocks scripts and images even without the clean-up", async () => {
    await popup.run(`(() => { const f = document.querySelector("iframe"); const policy = f.srcdoc.match(/<meta http-equiv="Content[^>]+>/)[0];
      const raw = document.createElement("iframe"); raw.setAttribute("sandbox", f.getAttribute("sandbox"));
      raw.srcdoc = policy + ${JSON.stringify(NASTY.replace(/<meta[^>]+>/, ""))}; raw.id = "raw"; raw.hidden = true; document.body.append(raw); })()`);
    await sleep(1000);
    assert.deepEqual(visited.filter((url) => url.includes("evil.example")), []);
    await popup.run("document.getElementById('raw').remove()");
    problems.length = 0; // the browser reports each blocked attempt
  });

  await step("remote images load only on request, without trackers", async () => {
    await click(popup, byText("Mostra immagini"));
    await until(() => visited.some((url) => url.includes("evil.example")), "image");
    await sleep(500);
    assert.deepEqual([...new Set(visited.filter((url) => url.includes("evil.example")))], ["https://evil.example/photo.png"]);
    problems.length = 0; // the fake image answers 404
  });

  await step("replies, keeping the draft if the popup closes", async () => {
    await click(popup, byText("Rispondi"));
    await popup.run(`(() => { const x = document.querySelector("textarea"); x.value = "Grazie, bellissime!"; x.dispatchEvent(new Event("input")); })()`);
    await popup.see(`chrome.storage.session.get(null).then((s) => s["draft:anna@example.com:foto"] === "Grazie, bellissime!")`);
    await popup.shot("reply-light");
    assert.ok(await popup.run(`(() => { const b = ${byText("Invia")}, r = b.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; })()`), "Send must be visible");
    await click(popup, byText("Invia"));
    await popup.see(shows("Risposta inviata."));
    assert.match(boxes[0].sent[0].raw, /^To: bruno@example\.com\r\n/);
    assert.equal(await popup.run(`chrome.storage.session.get(null).then((s) => "draft:anna@example.com:foto" in s)`), false);
  });

  await step("switches account and marks everything read, in the dark theme", async () => {
    const dark = await open("popup.html", "dark");
    await dark.see("document.querySelectorAll('.row').length === 20");
    await dark.shot("list-dark");
    await dark.run(`(() => { const s = document.querySelector("#bar select"); s.value = "lavoro@example.com"; s.dispatchEvent(new Event("change")); })()`);
    await dark.see(shows("Riunione"));
    await click(dark, button("Segna come letti tutti quelli in elenco"));
    await until(() => !boxes[1].messages.get("riunione").labelIds.includes("UNREAD"), "all read");
    const page = await open("options.html", "dark");
    await page.see(shows("lavoro@example.com"));
    await page.shot("options-dark");
  });

  await step("an expired Google session asks to reconnect, and reconnecting works", async () => {
    for (const box of boxes) Object.assign(box, { token: "none", signedIn: false });
    await options.run(`chrome.runtime.sendMessage({ type: "check" })`);
    assert.match(await worker.run("chrome.action.getTitle({})"), /anna@example\.com: L'accesso è scaduto/);
    const late = await open("popup.html");
    await late.see(shows("L'accesso è scaduto"));
    await late.shot("expired-light");
    await late.see(`!!${byText("Ricollega")}`);
    for (const box of boxes) box.signedIn = true;
    await options.run(`${byText("Ricollega")}.click()`);
    await options.see(shows("Collegato: anna@example.com"));
    assert.doesNotMatch(await worker.run("chrome.action.getTitle({})"), /anna@example\.com: L'accesso/);
  });

  await step("the disk holds only addresses, client IDs and options", async () => {
    const saved = await worker.run("chrome.storage.local.get(null)");
    assert.deepEqual(Object.keys(saved).sort(), ["accounts", "client"]);
    assert.deepEqual(Object.keys(saved.accounts[0]).sort(), ["clientId", "email", "primaryOnly"]);
  });

  const unexpected = problems.filter((text) => !/status of 401/.test(text));
  assert.deepEqual(unexpected, [], "errors reported by the browser");
  console.log(`\n${passed} browser checks passed`);
} catch (error) {
  console.error(`\nFAILED after ${passed} checks:`, error, problems);
  process.exitCode = 1;
} finally {
  await command("Browser.close").catch(() => {});
  socket?.close();
  server.closeAllConnections();
  server.close();
  // Wait for the browser to go: until then Windows keeps the profile's files locked.
  await Promise.race([closed, sleep(5000)]);
  browser.kill();
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
  } catch (error) {
    console.warn(`Could not delete ${work}: ${error.code}`);
  }
}
