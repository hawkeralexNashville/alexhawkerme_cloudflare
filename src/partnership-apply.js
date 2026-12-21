/**
 * Public partnership application endpoint.
 *
 * POST /api/partnership-apply
 * Saves valid applications to the optional DASHBOARD_KV binding.
 * When FORMSPREE_ENDPOINT is a Formspree form URL, a best-effort email
 * notification is sent after the KV write. Delivery failures never fail
 * an application that was already stored.
 */

const MAX_BODY_BYTES = 16_384;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORMSPREE_PREFIX = "https://formspree.io/f/";
const FORMSPREE_TIMEOUT_MS = 5000;

const FIELD_LIMITS = {
  name: 120,
  email: 160,
  pages: 2000,
  followers: 40,
  monetization: 80,
  earnings: 40,
  website: 400,
  about: 4000,
  website_confirm: 200,
};

export async function handlePartnershipApply(request, env, now = new Date(), fetchImpl = globalThis.fetch) {
  if (request.method !== "POST") {
    return applyJson(
      { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" },
      405,
      { Allow: "POST" },
    );
  }

  if (!originAllowed(request)) {
    return applyJson(
      { error: "This application did not come from this site.", code: "BAD_ORIGIN" },
      403,
    );
  }

  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return applyJson(
      { error: "That application is too large.", code: "TOO_LARGE" },
      413,
    );
  }

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return applyJson(
      { error: "The application could not be read.", code: "BAD_BODY" },
      400,
    );
  }

  if (byteLength(raw) > MAX_BODY_BYTES) {
    return applyJson(
      { error: "That application is too large.", code: "TOO_LARGE" },
      413,
    );
  }

  const fields = parseFields(raw, request.headers.get("Content-Type") || "");
  if (!fields) {
    return applyJson(
      { error: "The application could not be read.", code: "BAD_BODY" },
      400,
    );
  }

  if (fields.website_confirm) {
    return applyJson({ ok: true });
  }

  const invalid = validateFields(fields);
  if (invalid) {
    return applyJson({ error: invalid.error, code: invalid.code, field: invalid.field }, 400);
  }

  if (!env?.DASHBOARD_KV) {
    return applyJson(
      {
        error: "Applications cannot be saved right now. Please try again later.",
        code: "KV_NOT_CONFIGURED",
      },
      503,
    );
  }

  const submittedAt = now.toISOString();
  const id = shortId();
  const record = {
    submittedAt,
    status: "new",
    name: fields.name,
    email: fields.email,
    pages: fields.pages,
    followers: fields.followers,
    monetization: fields.monetization,
    earnings: fields.earnings,
    website: fields.website,
    about: fields.about,
  };

  try {
    await env.DASHBOARD_KV.put(`partnership_app:${submittedAt}:${id}`, JSON.stringify(record));
  } catch {
    return applyJson(
      { error: "The application could not be saved. Please try again.", code: "SAVE_FAILED" },
      500,
    );
  }

  const notified = await notifyFormspree(env, { applicationId: id, submittedAt, record }, fetchImpl);
  return applyJson({ ok: true, id, notified });
}

function formspreeEndpoint(env) {
  const value = env?.FORMSPREE_ENDPOINT;
  if (typeof value !== "string") return "";
  const endpoint = value.trim();
  if (!endpoint.startsWith(FORMSPREE_PREFIX) || endpoint.length <= FORMSPREE_PREFIX.length) {
    return "";
  }
  return endpoint;
}

async function notifyFormspree(env, { applicationId, submittedAt, record }, fetchImpl) {
  const endpoint = formspreeEndpoint(env);
  if (!endpoint || typeof fetchImpl !== "function") return false;

  const payload = {
    _subject: `New Publishing Partnership Application: ${record.name}`,
    _replyto: record.email,
    applicationId,
    submittedAt,
    name: record.name,
    email: record.email,
    pages: record.pages,
    followers: record.followers,
    monetizationStatus: record.monetization,
    monthlyEarnings: record.earnings,
    website: record.website,
    about: record.about,
  };

  try {
    const init = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(FORMSPREE_TIMEOUT_MS);
    }
    const response = await fetchImpl(endpoint, init);
    return Boolean(response && response.ok);
  } catch {
    return false;
  }
}

export function originAllowed(request) {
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

function parseFields(raw, contentType) {
  const type = contentType.toLowerCase();
  if (type.includes("application/json") || (!type && raw.trim().startsWith("{"))) {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      return normalizeFields(parsed);
    } catch {
      return null;
    }
  }

  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data") || !type) {
    try {
      const params = new URLSearchParams(raw);
      const parsed = {};
      for (const [key, value] of params.entries()) parsed[key] = value;
      return normalizeFields(parsed);
    } catch {
      return null;
    }
  }

  return null;
}

function normalizeFields(input) {
  const fields = {};
  for (const [key, limit] of Object.entries(FIELD_LIMITS)) {
    const value = input[key];
    fields[key] = typeof value === "string" ? value.trim().slice(0, limit) : "";
  }
  return fields;
}

function validateFields(fields) {
  if (!fields.name) {
    return { field: "name", code: "MISSING_NAME", error: "Please enter your name." };
  }
  if (!fields.email || !EMAIL_PATTERN.test(fields.email)) {
    return { field: "email", code: "INVALID_EMAIL", error: "Please enter a valid email address." };
  }
  if (!fields.pages) {
    return { field: "pages", code: "MISSING_PAGES", error: "Please share the Facebook page URL or URLs." };
  }
  if (!fields.about) {
    return { field: "about", code: "MISSING_ABOUT", error: "Please tell us a bit about your page and what you are hoping for." };
  }
  return null;
}

function shortId() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function applyJson(body, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (value != null) headers.set(key, String(value));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function byteLength(text) {
  return new TextEncoder().encode(String(text)).length;
}
