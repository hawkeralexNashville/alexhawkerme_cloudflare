/**
 * Password gate for /rojesh and everything under it, plus the monthly
 * dashboard API.
 *
 * Workers Static Assets serves the public site directly. wrangler.jsonc
 * sets run_worker_first for /rojesh, /rojesh/*, /create, /create/*, and
 * /api/*, so this module always runs before those files can be returned.
 * The password is the Worker secret ROJESH_PASSWORD. When that secret is
 * missing, the section stays closed. /rojesh/api/* also requires that
 * cookie, or a valid /create session. Dashboard reads UMAMI_API_KEY.
 * Facebook uploads and partnership applications write the optional
 * DASHBOARD_KV binding. /create uses CREATE_PASSWORD; see create-gate.js.
 */

import { handleDashboardRequest, privateJson } from "./dashboard.js";
import { handleFacebookGet, handleFacebookHistory, handleFacebookRestore, handleFacebookUpload } from "./facebook-api.js";
import { handlePartnershipApply } from "./partnership-apply.js";
import { createSessionFromRequest, handleCreate, isCreatePath } from "./create-gate.js";

const COOKIE_NAME = "rojesh_session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
const SESSION_VERSION = "v1";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (isCreatePath(url.pathname)) {
      try {
        return await handleCreate(request, env, url);
      } catch {
        return new Response("This page could not be opened. Try again in a moment.", {
          status: 500,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store",
            "X-Robots-Tag": "noindex, nofollow",
          },
        });
      }
    }
    if (isPublicApiPath(url.pathname)) {
      try {
        return await handlePublicApi(request, env, url);
      } catch {
        return new Response(JSON.stringify({
          error: "The application could not be processed.",
          code: "APPLY_FAILED",
        }), {
          status: 500,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    }
    if (!isProtectedPath(url.pathname)) {
      return env.ASSETS.fetch(request);
    }

    try {
      return await handleProtected(request, env, url);
    } catch {
      return renderMessage({
        status: 500,
        title: "Unavailable",
        heading: "Something went wrong",
        lede: "This page could not be opened. Try again in a moment.",
      });
    }
  },
};

async function handleProtected(request, env, url) {
  const alias = dashboardAlias(url);
  if (alias && (request.method === "GET" || request.method === "HEAD")) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: alias,
        ...PRIVATE_HEADERS,
      },
    });
  }

  const secret = env.ROJESH_PASSWORD;
  if (typeof secret !== "string" || secret.length === 0) {
    return renderMessage({
      status: 503,
      title: "Unavailable",
      heading: "Access is not configured yet",
      lede: "This section is closed.",
    });
  }

  if (isRojeshApi(url.pathname)) {
    return handleRojeshApi(request, env, secret, url);
  }

  if (request.method === "POST" && url.pathname === "/rojesh/logout") {
    if (!originAllowed(request)) {
      return renderMessage({
        status: 403,
        title: "Sign out",
        heading: "Sign out failed",
        lede: "This sign-out request did not come from this site.",
      });
    }
    return redirect("/rojesh/", clearCookie(request));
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

  const token = readCookie(request.headers.get("Cookie"), COOKIE_NAME);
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

function isPublicApiPath(pathname) {
  return pathname === "/api" || pathname.startsWith("/api/");
}

async function handlePublicApi(request, env, url) {
  const path = url.pathname.endsWith("/") && url.pathname !== "/api/"
    ? url.pathname.slice(0, -1)
    : url.pathname;
  if (path === "/api/partnership-apply") {
    return handlePartnershipApply(request, env);
  }
  return new Response(JSON.stringify({ error: "Not found", code: "NOT_FOUND" }), {
    status: 404,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function isProtectedPath(pathname) {
  return pathname === "/rojesh" || pathname.startsWith("/rojesh/");
}

function dashboardAlias(url) {
  if (url.pathname !== "/rojesh/monthlydashboard" && url.pathname !== "/rojesh/monthlydashboard/") {
    return "";
  }
  return `/rojesh/monthly-dashboard/${url.search}`;
}

function isRojeshApi(pathname) {
  return pathname === "/rojesh/api" || pathname.startsWith("/rojesh/api/");
}

function apiPath(pathname) {
  return pathname.endsWith("/") && pathname !== "/rojesh/api/" ? pathname.slice(0, -1) : pathname;
}

async function handleRojeshApi(request, env, secret, url) {
  const token = readCookie(request.headers.get("Cookie"), COOKIE_NAME);
  const rojeshOk = await sessionIsValid(token, secret);
  const createOk = await createSessionFromRequest(request, env);
  if (!rojeshOk && !createOk) {
    return privateJson({ error: "Sign in required", code: "UNAUTHENTICATED" }, 401);
  }

  const path = apiPath(url.pathname);
  if (path === "/rojesh/api/dashboard") {
    return handleDashboardGate(request, env);
  }
  if (path === "/rojesh/api/facebook") {
    return handleFacebookGate(request, env);
  }
  if (path === "/rojesh/api/facebook-upload") {
    return handleFacebookUploadGate(request, env);
  }
  if (path === "/rojesh/api/facebook-history") {
    return handleFacebookHistoryGate(request, env);
  }
  if (path === "/rojesh/api/facebook-restore") {
    return handleFacebookRestoreGate(request, env);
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

function formAction(pathname) {
  return pathname === "/rojesh/logout" ? "/rojesh/" : pathname;
}

function safeNextPath(value) {
  if (typeof value !== "string") return "/rojesh/";
  const candidate = value.trim();
  if (candidate.length === 0 || candidate.length > 2048) return "/rojesh/";
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) {
    return "/rojesh/";
  }
  if (candidate.includes("://") || /[\u0000-\u001F\u007F]/.test(candidate)) {
    return "/rojesh/";
  }

  let parsed;
  try {
    parsed = new URL(candidate, "https://alexhawker.me");
  } catch {
    return "/rojesh/";
  }
  if (parsed.origin !== "https://alexhawker.me") return "/rojesh/";

  const path = parsed.pathname;
  if (path !== "/rojesh" && !path.startsWith("/rojesh/")) return "/rojesh/";
  if (path === "/rojesh/logout") return "/rojesh/";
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
    encoder.encode("rojesh-password-check"),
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
  if (parts.length !== 3) return false;
  const [version, expText, signatureText] = parts;
  if (version !== SESSION_VERSION || !/^\d{1,12}$/.test(expText)) return false;

  const provided = base64UrlToBytes(signatureText);
  const expected = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      await hmacKey(secret),
      new TextEncoder().encode(`${version}.${expText}`),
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
    `${COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/rojesh",
    `Max-Age=${MAX_AGE_SECONDS}`,
    isHttps(request) ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

function clearCookie(request) {
  return [
    `${COOKIE_NAME}=`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/rojesh",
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
  // Referrer-Policy is same-origin on purpose. no-referrer makes browsers
  // send "Origin: null" when this form is posted, and the sign-in check
  // would reject the person's own browser.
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
