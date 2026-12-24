export const t = (key, ...values) => chrome.i18n.getMessage(key, values.map(String)) || key;

export function errorText(error) {
  const code = typeof error === "string" ? error : error?.code;
  return chrome.i18n.getMessage(`error_${code}`) || t("error_unknown");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

// Gmail sends previews with HTML entities.
export const decodeEntities = (text = "") =>
  text.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(amp|lt|gt|quot|apos|nbsp));/gi, (_, decimal, hex, name) =>
    name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16)),
  );

// Small DOM builder. Text always goes in as text, never as HTML.
export function el(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (name in element) element[name] = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

const ICONS = {
  back: "M15 5l-7 7 7 7",
  archive: "M4 5h16v4H4zM6 9v10h12V9M10 13h4",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  star: "M12 4l2.5 5.2 5.5.7-4 3.9 1 5.6-5-2.8-5 2.8 1-5.6-4-3.9 5.5-.7z",
  spam: "M8 3h8l5 5v8l-5 5H8l-5-5V8zM12 8v5M12 16v.5",
  read: "M3 10l9-6 9 6v10H3zM3 10l9 6 9-6",
  unread: "M3 6h18v12H3zM3 7l9 6 9-6",
  reply: "M10 6l-6 6 6 6M4 12h10a6 6 0 0 1 6 6",
  open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  refresh: "M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5",
  compose: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  settings: "M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  allRead: "M2 13l4 4 8-9M11 16l1 1 9-9",
};

function iconShape(icon) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", ICONS[icon]);
  svg.append(path);
  return svg;
}

export function iconButton(icon, label, onclick, properties = {}) {
  return el("button", { type: "button", className: "icon", title: label, "aria-label": label, onclick, ...properties }, iconShape(icon));
}

export function labelledButton(icon, label, onclick, className) {
  const button = el("button", { type: "button", className, onclick }, iconShape(icon), label);
  button.firstChild.setAttribute("style", "fill:none;stroke:currentColor;stroke-width:2;stroke-linejoin:round");
  return button;
}

// A coloured circle with the initial. The colour depends on the address, so a
// sender is always recognizable; no picture is requested from anywhere.
export function avatar({ name, email }) {
  const initial = name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?";
  let hue = 0;
  for (const char of (email || name).toLowerCase()) hue = (hue * 31 + char.codePointAt(0)) % 360;
  return el("span", { className: "avatar", style: `--hue:${(hue * 137) % 360}`, "aria-hidden": "true" }, initial.toUpperCase());
}

export function translatePage() {
  document.documentElement.lang = t("@@ui_locale").replace("_", "-");
  for (const element of document.querySelectorAll("[data-i18n]")) element.textContent = t(element.dataset.i18n);
  for (const element of document.querySelectorAll("[data-i18n-label]")) element.ariaLabel = t(element.dataset.i18nLabel);
}
