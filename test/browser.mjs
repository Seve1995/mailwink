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
const work = mkdtempSync(join(tmpdir(), "mailwink-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const boxes = [fakeGmail("anna@example.com"), fakeGmail("lavoro@example.com")];
let signingIn = boxes[0];
const visited = []; // requests to hosts that are not Google

execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test",
  "-keyout", join(work, "key.pem"), "-out", join(work, "cert.pem")], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
let slow = 0; // milliseconds before the fake Gmail answers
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
      if (slow) await sleep(slow);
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
  "--autoplay-policy=no-user-gesture-required", "--mute-audio", "about:blank",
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
    setTimeout(() => reject(new Error(`No answer: ${method} ${JSON.stringify(params).slice(0, 200)}`)), 20000).unref();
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
      await command("Page.bringToFront", {}, sessionId); // hidden tabs are not drawn
      const { data } = await command("Page.captureScreenshot", {}, sessionId);
      writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
    },
  };
}

async function open(page, scheme = "light") {
  const { targetId } = await command("Target.createTarget", { url: "about:blank" });
  const tab = await attach(targetId);
  if (page.startsWith("popup")) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 600, deviceScaleFactor: 1.5, mobile: false });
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
    assert.equal(await options.run("document.querySelector('h1').innerText"), "Mailwink");
  });

  const setPace = async (value) => {
    await options.run(`(() => { const s = document.getElementById("every"); s.value = "${value}"; s.dispatchEvent(new Event("change")); })()`);
    await options.see(`chrome.storage.local.get("settings").then(({ settings }) => settings.every === ${value})`);
  };

  const connect = async (box) => {
    signingIn = box;
    await options.run(`document.getElementById("add").click()`);
    await options.see(shows(`Collegato: ${box.email}`));
  };

  await step("checks live unless told otherwise", async () => {
    assert.equal(await options.run(`document.getElementById("every").selectedOptions[0].textContent`), "In tempo reale (circa 5 s)");
    assert.equal(await worker.run(`chrome.alarms.get("check").then((a) => a.periodInMinutes)`), 0.5);
    await setPace(30); // the other steps ask for each check
    await until(async () => (await worker.run(`chrome.alarms.get("check").then((a) => a.periodInMinutes)`)) === 30, "alarm");
  });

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
    for (let i = 1; i <= 22; i++) boxes[0].add({ id: `n${i}`, from: `Notiziario ${i} <n${i}@example.org>`, subject: `Numero ${i}`, text: "Le notizie della settimana: tutto quello che è successo in città, gli appuntamenti da non perdere e le offerte scelte per te" });
    await options.run(`(() => { document.getElementById("client").value = "123-abc.apps.googleusercontent.com";
      document.getElementById("project").requestSubmit(); })()`);
    await options.see(shows(`Collegato: ${boxes[0].email}`));
    assert.equal(await options.run(`document.getElementById("setup").open`), false);
    assert.equal(await worker.run("chrome.action.getBadgeText({})"), "23");
  });

  await step("the setup disappears once connected, and returns if another account is refused", async () => {
    assert.equal(await options.run(`document.getElementById("setup").checkVisibility()`), false);
    signingIn = boxes[1];
    boxes[1].refused = true;
    await options.run(`document.getElementById("add").click()`);
    await options.see(`${shows("rifiutato da Google")} && document.getElementById("client").checkVisibility()`);
    assert.equal(await options.run(`document.getElementById("client").value`), "");
    boxes[1].refused = false;
    await options.run("location.reload()");
    await options.see(`${shows(boxes[0].email)} && !document.getElementById("setup").checkVisibility()`);
  });

  await step("a second account needs only one click, and adds up", async () => {
    boxes[1].add({ id: "riunione", from: "Carla <carla@example.com>", subject: "Riunione", text: "Alle 10" });
    await connect(boxes[1]);
    await until(async () => (await worker.run("chrome.action.getBadgeText({})")) === "24", "badge 24");
    await options.shot("options-light");
  });

  await step("a new message is announced once, with sound", async () => {
    await options.run(`(() => { const s = document.getElementById("notice"); s.value = "text"; s.dispatchEvent(new Event("change")); })()`);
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

  await step("every sound can be heard, without distortion, and the choice is used", async () => {
    const heard = await options.run(`import("./lib/sounds.js").then(({ SOUNDS, play }) => Promise.all(Object.keys(SOUNDS).map(async (name) => {
      const rate = 44100;
      const context = new OfflineAudioContext(1, rate * 4, rate);
      let ended = 0;
      play(context, name).then(() => (ended = 1));
      const samples = (await context.startRendering()).getChannelData(0);
      const peak = (part) => part.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
      let loudest = 0; // strongest 0.4 s, in decibels
      for (let i = 0; i < rate * 2; i += 4410) loudest = Math.max(loudest, samples.subarray(i, i + rate * 0.4).reduce((sum, x) => sum + x * x, 0));
      return { name, ended, peak: peak(samples), after: peak(samples.subarray(rate * 3.6)), volume: 10 * Math.log10(loudest / rate / 0.4) };
    })))`);
    assert.equal(heard.length, await options.run("document.querySelectorAll('#tone optgroup option').length"));
    for (const s of heard) assert.ok(s.ended && s.peak < 0.8 && s.after < 0.001, JSON.stringify(s));
    const volumes = heard.map((s) => s.volume);
    assert.ok(Math.max(...volumes) - Math.min(...volumes) < 8, `similar volume: ${volumes}`);
    const sound = await attach((await targets()).find((x) => x.url.endsWith("offscreen.html")).targetId);
    await sound.run(`globalThis.tones = []; chrome.runtime.onMessage.addListener((m) => { if (m.type === "play") tones.push(m.tone); }); 1`);
    await options.run(`(() => { const s = document.getElementById("tone"); s.value = "harp"; s.dispatchEvent(new Event("change")); })()`);
    await sound.see(`tones.join() === "harp"`, "preview when choosing");
    await options.see(`chrome.storage.local.get("settings").then(({ settings }) => settings.tone === "harp")`);
    boxes[0].add({ id: "arpa", subject: "Con l'arpa" });
    await options.run(`chrome.runtime.sendMessage({ type: "check" })`);
    await sound.see(`tones.join() === "harp,harp"`, "chosen sound on arrival");
    boxes[0].messages.delete("arpa");
    boxes[0].history = boxes[0].history.filter(({ id }) => id !== "arpa");
    await options.run(`document.getElementById("tone").scrollIntoView({ block: "center" })`);
    await options.shot("sounds-light");
  });

  await step("a rich notification has a preview and working buttons", async () => {
    await options.run(`(() => { const s = document.getElementById("notice"); s.value = "rich"; s.dispatchEvent(new Event("change")); })()`);
    await options.see(`chrome.storage.local.get("settings").then(({ settings }) => settings.notice === "rich")`);
    await worker.run("shown.length = 0");
    await options.run(`document.getElementById("sample").click()`);
    await worker.see("shown.length === 1 && shown[0].buttons.length === 2", "sample");
    boxes[0].add({ id: "r1", from: "Gaia <gaia@example.com>", subject: "Cena", text: "Tu & io" });
    boxes[0].add({ id: "r2", from: "Ivo <ivo@example.com>", subject: "Treno" });
    await options.run(`chrome.runtime.sendMessage({ type: "check" }).then(() => 1)`);
    const last = await worker.run("shown.slice(1).map((o) => [o.title, o.message, o.buttons.map((b) => b.title).join()])");
    assert.deepEqual(last[0], ["Gaia", "Cena\nTu & io", "Segna come letto,Sposta nel cestino"]);
    assert.equal(last.length, 2);
    await worker.run(`chrome.notifications.onButtonClicked.dispatch("mail|anna@example.com|r1", 0); chrome.notifications.onButtonClicked.dispatch("mail|anna@example.com|r2", 1); 1`);
    await until(() => !boxes[0].messages.get("r1").labelIds.includes("UNREAD") && boxes[0].messages.get("r2").labelIds.includes("TRASH"), "buttons");
    for (const id of ["r1", "r2"]) boxes[0].messages.delete(id);
    boxes[0].history = boxes[0].history.filter(({ id }) => !/^r\d/.test(id));
    await options.shot("notice-options-light");
  });

  await step("new mail opens the extension's own window, which acts, adds up and closes", async () => {
    const find = async () => (await targets()).find((x) => x.url.endsWith("notice.html"));
    const checkMail = () => options.run(`chrome.runtime.sendMessage({ type: "check" }).then(() => 1)`);
    await options.run(`(() => { const s = document.getElementById("notice"); s.value = "window"; s.dispatchEvent(new Event("change")); })()`);
    await options.see(`chrome.storage.local.get("settings").then(({ settings }) => settings.notice === "window")`);
    await worker.run(`globalThis.icons = []; const set = chrome.action.setIcon.bind(chrome.action);
      chrome.action.setIcon = (o) => (icons.push(Object.keys(o)[0]), set(o)); 1`);
    boxes[0].add({ id: "w1", from: "Elena <elena@example.com>", subject: "Finestra", text: "Uno & due" });
    await checkMail();
    const target = await until(find, "notice window");
    const notice = await attach(target.targetId);
    await notice.see(`${shows("Finestra")} && ${shows("Elena")}`);
    await notice.shot("notice-light");
    await worker.see(`icons.length > 20 && icons.at(-1) === "path"`, "icon animation, then the normal icon");
    boxes[0].add({ id: "w2", from: "Fabio <fabio@example.com>", subject: "Seconda" });
    await checkMail();
    await notice.see("document.querySelectorAll('article').length === 2");
    assert.equal((await targets()).filter((x) => x.url.endsWith("notice.html")).length, 1);
    await click(notice, button("Sposta nel cestino")); // newest first
    await until(() => boxes[0].messages.get("w2").labelIds.includes("TRASH"), "trash from the window");
    await click(notice, button("Segna come letto"));
    await until(() => !boxes[0].messages.get("w1").labelIds.includes("UNREAD"), "read from the window");
    await until(async () => !(await find()), "window closed");
    const kept = await worker.run("chrome.storage.session.get(null).then((all) => JSON.stringify(all))");
    assert.doesNotMatch(JSON.stringify(JSON.parse(kept).notice), /Finestra|Elena/);
    assert.doesNotMatch(kept, /"parts"|"body"|"To"/, "previews may stay in memory, texts may not");
    boxes[0].add({ id: "w3", subject: "Da aprire", text: "Eccomi" });
    await checkMail();
    const again = await attach((await until(find, "second window")).targetId);
    await again.see("!!document.querySelector('.open')");
    await again.run("document.querySelector('.open').click()");
    await again.see(`location.pathname === "/popup.html" && !!document.querySelector("iframe") && ${shows("Da aprire")}`);
    await until(() => !boxes[0].messages.get("w3").labelIds.includes("UNREAD"), "read when opened");
    await again.run("window.close()").catch(() => {});
    await options.run(`chrome.runtime.sendMessage({ type: "check" }).then(() => 1)`); // so that the next step starts from the right count
    for (const id of ["w1", "w2", "w3"]) boxes[0].messages.delete(id);
    boxes[0].history = boxes[0].history.filter(({ id }) => !/^w\d/.test(id));
  });

  await step("live: new mail and mail read elsewhere show up by themselves", async () => {
    const count = () => worker.run("chrome.action.getBadgeText({})");
    await options.run(`(() => { const s = document.getElementById("notice"); s.value = "off"; s.dispatchEvent(new Event("change")); })()`);
    await options.run(`chrome.runtime.sendMessage({ type: "check" }).then(() => 1)`);
    const before = Number(await count());
    await setPace(0);
    boxes[0].add({ id: "vivo", subject: "Subito" });
    await until(async () => Number(await count()) === before + 1, "live arrival");
    boxes[0].api("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/batchModify", `Bearer ${boxes[0].token}`, { ids: ["vivo"], removeLabelIds: ["UNREAD"] });
    await until(async () => Number(await count()) === before, "live reading");
    await setPace(30);
    boxes[0].messages.delete("vivo");
    boxes[0].history = boxes[0].history.filter(({ id }) => id !== "vivo");
  });

  await step("the list is ready before Gmail answers", async () => {
    await options.run(`chrome.runtime.sendMessage({ type: "check" }).then(() => 1)`);
    slow = 1500;
    const early = await open("popup.html");
    await early.see("document.querySelectorAll('.row').length === 20 && document.body.classList.contains('busy')", "saved list");
    await click(early, byText("Tutti"));
    await early.see("document.querySelectorAll('.row').length === 20 && document.body.classList.contains('busy')", "other list");
    await early.see("!document.body.classList.contains('busy')", "refreshed");
    assert.ok(await early.run(shows("Carica altri")));
    slow = 0;
  });

  const setImages = async (on) => {
    await options.run(`(() => { const c = document.getElementById("showImages"); if (c.checked !== ${on}) c.click(); })()`);
    await options.see(`chrome.storage.local.get("settings").then(({ settings }) => settings.showImages === ${on})`);
  };
  assert.equal(await options.run(`document.getElementById("showImages").checked`), true, "images are shown unless told otherwise");
  await setImages(false);

  const popup = await open("popup.html");
  await step("popup lists unread mail and loads more", async () => {
    await popup.see(shows("Pranzo?"));
    assert.ok(await popup.run("[...document.querySelectorAll('.icon')].every((b) => b.offsetWidth >= 44 && b.offsetHeight >= 44)"), "large buttons");
    assert.equal(await popup.run("document.querySelectorAll('.row').length"), 20);
    assert.ok(Number(await popup.run("document.querySelector('.count').textContent")) > 0);
    await popup.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 200, y: 230 });
    await sleep(300);
    await popup.shot("list-light");
    assert.ok(await popup.run("document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth"), "no outer scrollbars");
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

  await step("if blocked, remote images load only on request, without trackers", async () => {
    await click(popup, byText("Mostra immagini"));
    await until(() => visited.some((url) => url.includes("evil.example")), "image");
    await sleep(500);
    assert.deepEqual([...new Set(visited.filter((url) => url.includes("evil.example")))], ["https://evil.example/photo.png"]);
    problems.length = 0; // the fake image answers 404
  });

  await step("by default remote images load at once, still without trackers", async () => {
    await setImages(true);
    visited.length = 0;
    await worker.run(`chrome.storage.session.set({ open: { email: "anna@example.com", messageId: "foto" } })`);
    const direct = await open("popup.html");
    await until(() => visited.some((url) => url.includes("evil.example")), "image");
    await sleep(500);
    assert.deepEqual([...new Set(visited.filter((url) => url.includes("evil.example")))], ["https://evil.example/photo.png"]);
    assert.equal(await direct.run(`!!document.querySelector("iframe") && !(${byText("Mostra immagini")})`), true);
    await options.run(`document.getElementById("showImages").scrollIntoView({ block: "center" })`);
    await options.shot("images-option");
    problems.length = 0;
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
    const height = await dark.run("document.body.offsetHeight");
    assert.ok(height < 320, `a short list makes a small popup: ${height}`);
    await dark.send("Emulation.setDeviceMetricsOverride", { width: 800, height, deviceScaleFactor: 1.5, mobile: false });
    await dark.shot("short-dark");
    await dark.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    await dark.shot("short-light");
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
    assert.deepEqual(Object.keys(saved).sort(), ["accounts", "client", "settings"]);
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
