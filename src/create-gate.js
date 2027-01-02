/**
 * Password gate for /create and everything under it.
 *
 * Separate from the Rojesh gate: different secret (CREATE_PASSWORD),
 * different cookie (create_session), and a signed payload that names
 * this gate. A Rojesh cookie or ROJESH_PASSWORD cannot open /create.
 */

import { privateJson } from "./dashboard.js";
import { handleDashboardRequest } from "./dashboard.js";
import { handleFacebookGet, handleFacebookHistory, handleFacebookRestore, handleFacebookUpload } from "./facebook-api.js";
import { handlePaySettingsGet, handlePaySettingsPut } from "./pay-settings.js";
import { handlePayRatesGet, handlePayRatesPut } from "./pay-rates.js";

export const CREATE_COOKIE_NAME = "create_session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
const SESSION_VERSION = "create.v1";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
};

export function isCreatePath(pathname) {
  return pathname === "/create" || pathname.startsWith("/create/");
}

export function isCreateApi(pathname) {
  return pathname === "/create/api" || pathname.startsWith("/create/api/");
}

export async function handleCreate(request, env, url) {
  const secret = env.CREATE_PASSWORD;
  if (typeof secret !== "string" || secret.length === 0) {
    if (isCreateApi(url.pathname)) {
      return privateJson({
        error: "CREATE_PASSWORD is not configured yet",
        code: "NOT_CONFIGURED",
      }, 503);
    }
    return renderMessage({
      status: 503,
      title: "Unavailable",
      heading: "Access is not configured yet",
      lede: "This section is closed.",
    });
  }

  if (isCreateApi(url.pathname)) {
    return handleCreateApi(request, env, secret, url);
  }

  if (request.method === "POST" && url.pathname === "/create/logout") {
    if (!originAllowed(request)) {
      return renderMessage({
        status: 403,
        title: "Sign out",
        heading: "Sign out failed",
        lede: "This sign-out request did not come from this site.",
      });
    }
    return redirect("/create/", clearCookie(request));
  }

  if (request.method === "POST") {
    return handleLogin(request, secret, url);
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.", {
      status: 405,
      headers: {
        ...PRIVATE_HEADERS,
        Allow: "GET, HEAD, POST",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const token = readCookie(request.headers.get("Cookie"), CREATE_COOKIE_NAME);
  if (await sessionIsValid(token, secret)) {
    const asset = await env.ASSETS.fetch(request);
    return withPrivateHeaders(asset);
  }

  return renderLogin({
    request,
    status: 200,
    next: safeNextPath(url.pathname),
    action: formAction(url.pathname),
  });
}

export async function createSessionFromRequest(request, env) {
  const secret = env.CREATE_PASSWORD;
  if (typeof secret !== "string" || secret.length === 0) return false;
  const token = readCookie(request.headers.get("Cookie"), CREATE_COOKIE_NAME);
  return sessionIsValid(token, secret);
}

async function handleCreateApi(request, env, secret, url) {
  const token = readCookie(request.headers.get("Cookie"), CREATE_COOKIE_NAME);
  if (!(await sessionIsValid(token, secret))) {
    const path = apiPath(url.pathname);
    if (isOwnerFacebookWritePath(path) && readCookie(request.headers.get("Cookie"), "rojesh_session")) {
      return privateJson({ error: "Forbidden", code: "FORBIDDEN" }, 403);
    }
    return privateJson({ error: "Sign in required", code: "UNAUTHENTICATED" }, 401);
  }

  const path = apiPath(url.pathname);
  if (path === "/create/api/dashboard") {
    return handleDashboardGate(request, env);
  }
  if (path === "/create/api/facebook") {
    return handleFacebookGate(request, env);
  }
  if (path === "/create/api/facebook-upload") {
    return handleFacebookUploadGate(request, env);
  }
  if (path === "/create/api/facebook-history") {
    return handleFacebookHistoryGate(request, env);
  }
  if (path === "/create/api/facebook-restore") {
    return handleFacebookRestoreGate(request, env);
  }
  if (path === "/create/api/pay-settings") {
    return handlePaySettingsGate(request, env);
  }
  if (path === "/create/api/pay-rates") {
    return handlePayRatesGate(request, env);
  }

  return privateJson({ error: "Not found", code: "NOT_FOUND" }, 404);
}

async function handleDashboardGate(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return privateJson(
      { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
      405,
      { Allow: "GET, HEAD" },
    );
  }

  try {
    const response = await handleDashboardRequest(request, env);
    if (request.method === "HEAD") {
      await response.body?.cancel?.();
      return new Response(null, { status: response.status, headers: response.headers });
    }
    return response;
  } catch {
    return privateJson(
      { error: "The dashboard could not be built.", code: "DASHBOARD_FAILED" },
      500,
    );
  }
}

async function handleFacebookGate(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return privateJson(
      { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
      405,
      { Allow: "GET, HEAD" },
    );
  }

  try {
    const response = await handleFacebookGet(request, env);
    if (request.method === "HEAD") {
      await response.body?.cancel?.();
      return new Response(null, { status: response.status, headers: response.headers });
    }
    return response;
  } catch {
    return privateJson(
      { error: "The Facebook snapshot could not be loaded.", code: "FACEBOOK_FAILED" },
      500,
    );
  }
}

async function handleFacebookUploadGate(request, env) {
  if (request.method !== "POST") {
    return privateJson(
      { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
      405,
      { Allow: "POST" },
    );
  }
  if (!originAllowed(request)) {
    return privateJson(
      { error: "This upload did not come from this site.", code: "BAD_ORIGIN" },
      403,
    );
  }

  try {
    return await handleFacebookUpload(request, env);
  } catch {
    return privateJson(
      { error: "The Facebook CSV could not be uploaded.", code: "UPLOAD_FAILED" },
      500,
    );
  }
}

async function handleFacebookHistoryGate(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return privateJson(
      { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
      405,
      { Allow: "GET, HEAD" },
    );
  }

  try {
    const response = await handleFacebookHistory(request, env);
    if (request.method === "HEAD") {
      await response.body?.cancel?.();
      return new Response(null, { status: response.status, headers: response.headers });
    }
    return response;
  } catch {
    return privateJson(
      { error: "Upload history could not be loaded.", code: "HISTORY_FAILED" },
      500,
    );
  }
}

async function handleFacebookRestoreGate(request, env) {
  if (request.method !== "POST") {
    return privateJson(
      { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
      405,
      { Allow: "POST" },
    );
  }
  if (!originAllowed(request)) {
    return privateJson(
      { error: "This restore did not come from this site.", code: "BAD_ORIGIN" },
      403,
    );
  }

  try {
    return await handleFacebookRestore(request, env);
  } catch {
    return privateJson(
      { error: "That upload could not be restored.", code: "RESTORE_FAILED" },
      500,
    );
  }
}

async function handlePaySettingsGate(request, env) {
  if (request.method === "GET" || request.method === "HEAD") {
    try {
      const response = await handlePaySettingsGet(request, env);
      if (request.method === "HEAD") {
        await response.body?.cancel?.();
        return new Response(null, { status: response.status, headers: response.headers });
      }
      return response;
    } catch {
      return privateJson(
        { error: "Pay settings could not be loaded.", code: "SETTINGS_FAILED" },
        500,
      );
    }
  }

  if (request.method === "PUT" || request.method === "POST") {
    if (!originAllowed(request)) {
      return privateJson(
        { error: "This settings change did not come from this site.", code: "BAD_ORIGIN" },
        403,
      );
    }
    try {
      return await handlePaySettingsPut(request, env);
    } catch {
      return privateJson(
        { error: "Pay settings could not be saved.", code: "SETTINGS_FAILED" },
        500,
      );
    }
  }

  return privateJson(
    { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
    405,
    { Allow: "GET, HEAD, PUT, POST" },
  );
}

async function handlePayRatesGate(request, env) {
  if (request.method === "GET" || request.method === "HEAD") {
    try {
      const response = await handlePayRatesGet(request, env);
      if (request.method === "HEAD") {
        await response.body?.cancel?.();
        return new Response(null, { status: response.status, headers: response.headers });
      }
      return response;
    } catch {
      return privateJson(
        { error: "Pay rates could not be loaded.", code: "RATES_FAILED" },
        500,
      );
    }
  }

  if (request.method === "PUT" || request.method === "POST") {
    if (!originAllowed(request)) {
      return privateJson(
        { error: "This rates change did not come from this site.", code: "BAD_ORIGIN" },
        403,
      );
    }
    try {
      return await handlePayRatesPut(request, env);
    } catch {
      return privateJson(
        { error: "Pay rates could not be saved.", code: "RATES_FAILED" },
        500,
      );
    }
  }

  return privateJson(
    { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
    405,
    { Allow: "GET, HEAD, PUT, POST" },
  );
}

async function handleLogin(request, secret, url) {
  const fallback = safeNextPath(url.pathname);
  const action = formAction(url.pathname);

  if (!originAllowed(request)) {
    return renderLogin({
      request,
      status: 403,
      error: "Sign-in could not be completed from this page.",
      next: fallback,
      action,
    });
  }

  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    return renderLogin({
      request,
      status: 413,
      error: "That password is not correct.",
      next: fallback,
      action,
    });
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return renderLogin({
      request,
      status: 400,
      error: "That password is not correct.",
      next: fallback,
      action,
    });
  }

  const postedNext = form.get("next");
  const next = typeof postedNext === "string" ? safeNextPath(postedNext) : fallback;
  const postedPassword = form.get("password");
  const password = typeof postedPassword === "string" ? postedPassword : "";
  const accepted = await passwordMatches(password, secret);

  if (!accepted) {
    return renderLogin({
      request,
      status: 401,
      error: "That password is not correct.",
      next,
      action,
    });
  }

  const token = await signSession(secret);
  return redirect(next, sessionCookie(token, request));
}

function apiPath(pathname) {
  return pathname.endsWith("/") && pathname !== "/create/api/" ? pathname.slice(0, -1) : pathname;
}

function isOwnerFacebookWritePath(path) {
  return path === "/create/api/facebook-upload"
    || path === "/create/api/facebook-history"
    || path === "/create/api/facebook-restore";
}

function formAction(pathname) {
  return pathname === "/create/logout" ? "/create/" : pathname;
}

function safeNextPath(value) {
  if (typeof value !== "string") return "/create/";
  const candidate = value.trim();
  if (candidate.length === 0 || candidate.length > 2048) return "/create/";
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) {
    return "/create/";
  }
  if (candidate.includes("://") || /[\u0000-\u001F\u007F]/.test(candidate)) {
    return "/create/";
  }

  let parsed;
  try {
    parsed = new URL(candidate, "https://alexhawker.me");
  } catch {
    return "/create/";
  }
  if (parsed.origin !== "https://alexhawker.me") return "/create/";

  const path = parsed.pathname;
  if (path !== "/create" && !path.startsWith("/create/")) return "/create/";
  if (path === "/create/logout") return "/create/";
  if (path === "/create/api" || path.startsWith("/create/api/")) return "/create/";
  return path;
}

function originAllowed(request) {
  const expected = new URL(request.url).origin;
  const origin = request.headers.get("Origin");
  if (origin) return origin === expected;
  const referer = request.headers.get("Referer");
  if (!referer) return true;
  try {
    return new URL(referer).origin === expected;
  } catch {
    return false;
  }
}

async function passwordMatches(input, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode("create-password-check"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const [left, right] = await Promise.all([
    crypto.subtle.sign("HMAC", key, encoder.encode(input)),
    crypto.subtle.sign("HMAC", key, encoder.encode(secret)),
  ]);
  return crypto.subtle.timingSafeEqual(left, right);
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function signSession(secret) {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS;
  const payload = `${SESSION_VERSION}.${exp}`;
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    new TextEncoder().encode(payload),
  );
  return `${payload}.${bytesToBase64Url(signature)}`;
}

async function sessionIsValid(token, secret) {
  if (typeof token !== "string" || token.length > 512) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [gate, version, expText, signatureText] = parts;
  if (gate !== "create" || version !== "v1" || !/^\d{1,12}$/.test(expText)) return false;

  const provided = base64UrlToBytes(signatureText);
  const expected = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      await hmacKey(secret),
      new TextEncoder().encode(`${gate}.${version}.${expText}`),
    ),
  );
  const comparable = provided && provided.length === expected.length ? provided : expected;
  const signatureMatches = crypto.subtle.timingSafeEqual(comparable, expected);
  if (!provided || provided.length !== expected.length || !signatureMatches) return false;

  const exp = Number(expText);
  const now = Math.floor(Date.now() / 1000);
  return exp >= now && exp <= now + MAX_AGE_SECONDS + 120;
}

function readCookie(header, name) {
  if (!header) return "";
  for (const part of header.split(";")) {
    const item = part.trim();
    const separator = item.indexOf("=");
    if (separator === -1) continue;
    if (item.slice(0, separator) === name) return item.slice(separator + 1);
  }
  return "";
}

function sessionCookie(token, request) {
  return [
    `${CREATE_COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/create",
    `Max-Age=${MAX_AGE_SECONDS}`,
    isHttps(request) ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

function clearCookie(request) {
  return [
    `${CREATE_COOKIE_NAME}=`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/create",
    "Max-Age=0",
    isHttps(request) ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

function isHttps(request) {
  return new URL(request.url).protocol === "https:";
}

function redirect(location, setCookie) {
  const headers = {
    Location: location,
    "Set-Cookie": setCookie,
    ...PRIVATE_HEADERS,
  };
  return new Response(null, { status: 303, headers });
}

function withPrivateHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("CDN-Cache-Control", "no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  const vary = headers.get("Vary");
  headers.set("Vary", vary ? `${vary}, Cookie` : "Cookie");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function renderLogin({ request, status, next, action, error = "" }) {
  const errorHtml = error
    ? `<p class="gate-error" id="gate-error" role="alert">${escapeHtml(error)}</p>`
    : "";
  const describedBy = error ? ' aria-invalid="true" aria-describedby="gate-error"' : "";
  const extra = `<form class="gate" method="post" action="${escapeHtml(action)}">
        <input type="hidden" name="next" value="${escapeHtml(next)}">
        ${errorHtml}
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" maxlength="1024" required autofocus${describedBy}>
        <button type="submit">Continue</button>
      </form>`;
  return renderMessage({
    request,
    status,
    title: "Sign in",
    kicker: "Private",
    heading: "Sign in",
    lede: "Enter the password to open this page.",
    extra,
  });
}

function renderMessage({ request, status, title, kicker = "Private", heading, lede, extra = "" }) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="theme-color" content="#f3eee4">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="/css/site.css">
</head>
<body>
  <div class="stage">
    <main class="card">
      <p class="monogram" aria-hidden="true">AH</p>
      <p class="kicker">${escapeHtml(kicker)}</p>
      <h1>${escapeHtml(heading)}</h1>
      <p class="lede">${escapeHtml(lede)}</p>
      ${extra}
    </main>
  </div>
</body>
</html>
`;
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    ...PRIVATE_HEADERS,
  };
  if (request && request.method === "HEAD") {
    return new Response(null, { status, headers });
  }
  return new Response(html, { status, headers });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function bytesToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  let binary;
  try {
    binary = atob(padded.replaceAll("-", "+").replaceAll("_", "/"));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
