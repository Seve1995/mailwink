import { plain } from "./mime.js";

// Email HTML is untrusted. It is parsed in an inert document and rebuilt from
// an allowlist, then shown in a sandboxed frame whose own policy forbids
// scripts, forms and (unless the user asks) any remote request.

const DROP = new Set(
  ("script style head title template noscript iframe frame frameset object embed applet svg math audio video " +
    "canvas textarea select option link meta base noembed noframes xmp plaintext").split(" "),
);
const KEEP = new Set(
  ("a abbr b blockquote br caption center code col colgroup dd del div dl dt em font h1 h2 h3 h4 h5 h6 hr i img ins " +
    "li ol p pre q s small span strike strong sub sup table tbody td tfoot th thead tr tt u ul").split(" "),
);
const ATTRIBUTES = new Set(
  ("align alt bgcolor border cellpadding cellspacing color colspan dir face height lang rowspan size start title " +
    "valign width").split(" "),
);
const STYLES =
  /^(color|background-color|font(-.+)?|text-.+|letter-spacing|word-.+|overflow-wrap|line-height|white-space.*|direction|vertical-align|list-style-type|margin(-.+)?|padding(-.+)?|border(-(top|right|bottom|left))?(-(width|style|color))?|border.*-radius|border-(collapse|spacing)|(min-|max-)?(width|height)|display|float|clear|table-layout|opacity|visibility|overflow(-.)?)$/;
const DATA_IMAGE = /^data:image\/(png|gif|jpeg|webp);base64,[a-z0-9+/=\s]+$/i;

function webUrl(value) {
  try {
    const url = new URL(value.trim());
    if (!/^https?:$/.test(url.protocol)) return null;
    url.username = url.password = ""; // "https://bank.com@evil.example" opens evil.example
    return url;
  } catch {
    return null;
  }
}

function copyStyle(from, to) {
  for (const name of from.style) {
    const value = from.style.getPropertyValue(name);
    if (STYLES.test(name) && !/[(]/.test(value.replace(/\b(rgba?|hsla?|calc)\(/gi, ""))) {
      to.style.setProperty(name, value, from.style.getPropertyPriority(name));
    }
  }
}

function cleanImage(source, output, report) {
  const src = source.getAttribute("src")?.trim() ?? "";
  if (DATA_IMAGE.test(src)) {
    output.setAttribute("src", src);
    return true;
  }
  const url = webUrl(src);
  if (!url) return false;
  const tiny = ["width", "height"].some((side) => {
    const size = parseFloat(source.style[side] || source.getAttribute(side));
    return size <= 1;
  });
  if (tiny) return false; // invisible images are almost always trackers
  report.images++;
  if (!report.showImages) return false;
  url.protocol = "https:";
  output.setAttribute("src", url.href);
  return true;
}

function copy(source, target, doc, report) {
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      target.append(doc.createTextNode(node.data));
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = node.localName;
    if (DROP.has(tag)) continue;
    if (!KEEP.has(tag)) {
      copy(node, target, doc, report);
      continue;
    }
    const element = doc.createElement(tag);
    for (const { name, value } of node.attributes) if (ATTRIBUTES.has(name)) element.setAttribute(name, value);
    copyStyle(node, element);
    if (tag === "img" && !cleanImage(node, element, report)) {
      if (node.alt) target.append(doc.createTextNode(node.alt));
      continue;
    }
    copy(node, element, doc, report);
    target.append(element);
    if (tag !== "a") continue;
    const url = webUrl(node.getAttribute("href") ?? "");
    linkTo(element, url);
    const host = url && disguised(element.textContent, url);
    if (host) {
      const note = doc.createElement("span");
      note.style.cssText = "font:12px system-ui,sans-serif;color:#b3261e;background:#fff;visibility:visible";
      note.textContent = ` [→ ${host}]`;
      target.append(note);
    }
  }
}

// The real host, if the text of a link names a different site.
function disguised(text, url) {
  const shown = plain(text).trim().match(/^(?:https?:\/\/)?([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)(?=[/:?#\s]|$)/iu)?.[1];
  const named = shown && webUrl(`https://${shown}`);
  if (!named) return null;
  const [a, b] = [named, url].map(({ hostname }) => `.${hostname.replace(/^www\./, "")}`);
  return a.endsWith(b) || b.endsWith(a) ? null : url.hostname;
}

function linkTo(element, url) {
  if (!url) return;
  element.setAttribute("href", url.href);
  element.setAttribute("title", url.href); // show where the link really goes
  element.setAttribute("target", "_blank");
  element.setAttribute("rel", "noopener noreferrer");
}

function appendText(text, target, doc) {
  const box = doc.createElement("div");
  box.style.whiteSpace = "pre-wrap";
  let end = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>"'.,;:!?)\]]/g)) {
    box.append(doc.createTextNode(text.slice(end, match.index)));
    const link = doc.createElement("a");
    linkTo(link, webUrl(match[0]));
    link.textContent = match[0];
    box.append(link);
    end = match.index + match[0].length;
  }
  box.append(doc.createTextNode(text.slice(end)));
  target.append(box);
}

// blocks: [{ html, content }]. Returns the frame's document and how many remote images it had.
export function emailDocument(blocks, { showImages = false } = {}) {
  const doc = document.implementation.createHTMLDocument("");
  const report = { images: 0, showImages };
  for (const { html, content } of blocks) {
    if (html) copy(new DOMParser().parseFromString(content, "text/html").body, doc.body, doc, report);
    else appendText(content, doc.body, doc);
  }
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${showImages ? " https:" : ""}`;
  return {
    images: report.images,
    source:
      `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">` +
      `<meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off">` +
      `<style>html{background:#fff;color:#202124;color-scheme:light}body{margin:16px;font:16px/1.5 system-ui,sans-serif;` +
      `overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}</style></head>` +
      `${doc.body.outerHTML}</html>`,
  };
}
