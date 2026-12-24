const encoder = new TextEncoder();

export function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeBody(data, charset) {
  const bytes = Uint8Array.from(atob(data.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder(charset || "windows-1252").decode(bytes);
    } catch {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  }
}

// Invisible characters that reverse or hide text, used to disguise names and addresses.
export const plain = (text) => text.replace(/[\u200b\u2060\ufeff\u202a-\u202e\u2066-\u2069]/g, "");

export function header(part, name) {
  const wanted = name.toLowerCase();
  return plain((part?.headers ?? []).find((h) => h.name.toLowerCase() === wanted)?.value ?? "");
}

// "Name <a@b.c>, d@e.f" -> [{ name, email }], ignoring commas inside quotes.
export function parseAddresses(value) {
  return (value.match(/(?:"(?:\\.|[^"\\])*"|[^,"])+/g) ?? [])
    .map((entry) => {
      const match = entry.match(/^(.*)<([^<>]*)>\s*$/s);
      const email = (match ? match[2] : entry).trim();
      const name = match ? match[1].trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1") : "";
      return { name: name || email, email };
    })
    .filter(({ email }) => /^[^\s<>,;:"@]+@[^\s<>,;:"@]+$/.test(email));
}

export function sender(message) {
  const from = header(message.payload, "From");
  return parseAddresses(from)[0] ?? { name: from, email: "" };
}

const charsetOf = (part) => header(part, "Content-Type").match(/charset\s*=\s*"?([^\s";]+)/i)?.[1];
const isAttachment = (part) =>
  Boolean(part.filename) || /^\s*attachment/i.test(header(part, "Content-Disposition"));

// Picks what to show, in reading order: [{ html: boolean, content }], plus attachment names.
export async function readBody(payload, loadAttachment) {
  const attachments = [];

  async function visit(part) {
    if (part.parts && part.mimeType !== "message/rfc822") {
      const children = [];
      for (const child of part.parts) children.push(await visit(child));
      if (part.mimeType !== "multipart/alternative") return children.flat();
      const filled = children.filter((child) => child.length);
      return filled.findLast((child) => child.some((c) => c.html)) ?? filled.at(-1) ?? [];
    }
    if (isAttachment(part) || !/^text\/(html|plain)$/.test(part.mimeType ?? "")) {
      if (part.filename) attachments.push(plain(part.filename));
      return [];
    }
    let data = part.body?.data;
    if (!data && part.body?.attachmentId) data = (await loadAttachment(part.body.attachmentId)).data;
    if (!data) return [];
    return [{ html: part.mimeType === "text/html", content: decodeBody(data, charsetOf(part)) }];
  }

  return { blocks: await visit(payload), attachments };
}

function encodeHeader(text) {
  const clean = text.replace(/[\r\n]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(clean) && clean.length < 900) return clean;
  const words = [];
  let chunk = "";
  for (const char of clean) {
    if (encoder.encode(chunk + char).length > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${toBase64(encoder.encode(word))}?=`).join("\r\n ");
}

export function replyRecipients(message) {
  const replyTo = parseAddresses(header(message.payload, "Reply-To"));
  return (replyTo.length ? replyTo : parseAddresses(header(message.payload, "From"))).map((a) => a.email);
}

// Whether a reply would reach someone other than the sender shown.
export function repliesElsewhere(message) {
  const from = sender(message).email.toLowerCase();
  return replyRecipients(message).some((email) => email.toLowerCase() !== from);
}

// Plain-text reply to the sender, ready for messages.send. Gmail fills in From and Date.
export function buildReply(message, text) {
  const recipients = replyRecipients(message);
  if (!recipients.length) throw new Error("no recipient");
  const subject = header(message.payload, "Subject");
  const ids = (name) => header(message.payload, name).match(/<[^<>\s]+>/g) ?? [];
  const messageId = ids("Message-ID").slice(0, 1);
  const references = [...ids("References"), ...messageId];
  const lines = [
    `To: ${recipients.join(",\r\n ")}`,
    `Subject: ${encodeHeader(/^re:/i.test(subject) ? subject : `Re: ${subject}`)}`,
    ...(messageId.length ? [`In-Reply-To: ${messageId[0]}`] : []),
    ...(references.length ? [`References: ${references.join("\r\n ")}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    ...(toBase64(encoder.encode(text.replace(/\r?\n/g, "\r\n"))).match(/.{1,76}/g) ?? [""]),
  ];
  return toBase64(encoder.encode(lines.join("\r\n"))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
