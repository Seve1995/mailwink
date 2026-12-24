import { getSession, setSession } from "./store.js";

// The narrowest Gmail scope that can move a message to the trash. It cannot
// delete permanently, but it does include sending.
export const SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export const CLIENT_ID = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const PROFILE_URL = "https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const NEEDS_USER = new Set([
  "interaction_required",
  "login_required",
  "consent_required",
  "account_selection_required",
]);

export class MailError extends Error {
  constructor(code) {
    super(code);
    this.name = "MailError";
    this.code = code;
  }
}

export function authUrl({ clientId, email, redirectUri, state, interactive }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "token",
    scope: SCOPE,
    state,
  });
  if (email) params.set("login_hint", email);
  if (!interactive) params.set("prompt", "none");
  else if (!email) params.set("prompt", "select_account");
  return `${AUTH_URL}?${params}`;
}

export function parseRedirect(url, state, now = Date.now()) {
  const { hash, search } = new URL(url);
  const params = new URLSearchParams(hash.length > 1 ? hash.slice(1) : search);
  if (params.get("state") !== state) throw new MailError("oauth");
  const error = params.get("error");
  if (error === "access_denied") throw new MailError("denied");
  if (NEEDS_USER.has(error)) throw new MailError("expired");
  const value = params.get("access_token");
  if (error || !value) throw new MailError("oauth");
  if (!(params.get("scope") ?? "").split(" ").includes(SCOPE)) throw new MailError("scope");
  return { value, expires: now + Number(params.get("expires_in") || 0) * 1000 };
}

// Opens Google's own page (or, when not interactive, asks silently using the
// Google session already open in the browser).
export async function requestToken({ clientId, email }, interactive) {
  const state = crypto.randomUUID();
  const url = authUrl({
    clientId,
    email,
    redirectUri: chrome.identity.getRedirectURL(),
    state,
    interactive,
  });
  let redirect;
  try {
    redirect = await chrome.identity.launchWebAuthFlow(
      interactive
        ? { url, interactive }
        : { url, interactive, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 15000 },
    );
  } catch (error) {
    if (/could not be loaded/i.test(error?.message)) throw new MailError("offline");
    throw new MailError(interactive ? "denied" : "expired");
  }
  if (!redirect) throw new MailError(interactive ? "denied" : "expired");
  return parseRedirect(redirect, state);
}

// Google treats the address in a silent request only as a hint, so make sure the
// token opens the mailbox it was requested for.
async function verify(token, email) {
  let response;
  try {
    response = await fetch(PROFILE_URL, {
      headers: { Authorization: `Bearer ${token.value}` },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new MailError("offline");
  }
  if (response.status === 429 || response.status >= 500) throw new MailError("busy");
  if (response.status === 403) throw new MailError("apiDisabled");
  if (!response.ok) throw new MailError("expired");
  if ((await response.json()).emailAddress !== email) throw new MailError("expired");
}

const pending = new Map();

// `rejected` is a token Gmail has just refused, so it must not be reused.
export async function getToken(account, rejected) {
  const key = `token:${account.email}`;
  const cached = await getSession(key);
  if (cached && cached.value !== rejected && cached.expires > Date.now() + 60_000) return cached.value;
  if (!pending.has(key)) {
    pending.set(
      key,
      requestToken(account, false)
        .then(async (token) => {
          await verify(token, account.email);
          await setSession(key, token);
          return token.value;
        })
        .finally(() => pending.delete(key)),
    );
  }
  return pending.get(key);
}

// Withdraws the permission at Google. Returns false if Google could not confirm it.
export async function revoke(account) {
  try {
    const token = await getToken(account);
    const response = await fetch(REVOKE_URL, {
      method: "POST",
      body: new URLSearchParams({ token }),
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
