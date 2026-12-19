/**
 * Facebook snapshot API for the Pages Dashboard.
 *
 * GET  /rojesh/api/facebook?month=YYYY-MM
 * POST /rojesh/api/facebook-upload
 *
 * Live uploads land in the optional DASHBOARD_KV binding. When that
 * binding is missing, reads fall back to the static monthly JSON.
 */

import { privateJson } from "./dashboard.js";
import { buildSnapshot, isMonthKey } from "./facebook-csv.js";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const KV_MISSING_ERROR = "Facebook CSV uploads need a Cloudflare KV namespace. In the Cloudflare dashboard, open Workers & Pages → alexhawkerme-cloudflare → Settings → Bindings, then add a KV namespace named DASHBOARD_KV.";

export function facebookKvKey(month) {
  return `facebook:${month}`;
}

export function storageConfigured(env) {
  return Boolean(env?.DASHBOARD_KV);
}

export async function handleFacebookGet(request, env, now = new Date()) {
  const url = new URL(request.url);
  const month = parseMonth(url.searchParams.get("month"), now);
  if (month.error) {
    return facebookJson({ error: month.error, code: "BAD_MONTH", storageConfigured: storageConfigured(env) }, 400);
  }

  const configured = storageConfigured(env);
  if (configured) {
    try {
      const stored = await env.DASHBOARD_KV.get(facebookKvKey(month.value), "json");
      if (stored && typeof stored === "object") {
        return facebookJson({ ...stored, storageConfigured: true });
      }
    } catch {
      // A KV read failure falls through to the static snapshot.
    }
  }

  const fallback = await readStaticSnapshot(request, env, month.value);
  if (fallback) {
    return facebookJson({ ...fallback, storageConfigured: configured });
  }

  return facebookJson({
    error: `No Facebook snapshot is available for ${month.value}.`,
    code: "NOT_FOUND",
    storageConfigured: configured,
  }, 404);
}

export async function handleFacebookUpload(request, env, now = new Date()) {
  if (!storageConfigured(env)) {
    return facebookJson({
      error: KV_MISSING_ERROR,
      code: "KV_NOT_CONFIGURED",
      storageConfigured: false,
    }, 503);
  }

  const declaredLength = Number(request.headers.get("Content-Length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES) {
    return facebookJson({
      error: "That CSV is larger than 10 MB. Export a smaller date range and try again.",
      code: "TOO_LARGE",
      storageConfigured: true,
    }, 413);
  }

  let csvText = "";
  let monthOverride = "";
  try {
    const extracted = await readUpload(request);
    csvText = extracted.csvText;
    monthOverride = extracted.month;
  } catch (error) {
    return facebookJson({
      error: error.message || "The upload could not be read.",
      code: error.code || "BAD_UPLOAD",
      storageConfigured: true,
    }, error.status || 400);
  }

  if (!csvText.trim()) {
    return facebookJson({
      error: "Choose a Meta Business Suite CSV export to upload.",
      code: "EMPTY_CSV",
      storageConfigured: true,
    }, 400);
  }
  if (byteLength(csvText) > MAX_UPLOAD_BYTES) {
    return facebookJson({
      error: "That CSV is larger than 10 MB. Export a smaller date range and try again.",
      code: "TOO_LARGE",
      storageConfigured: true,
    }, 413);
  }

  const url = new URL(request.url);
  const month = monthOverride || url.searchParams.get("month") || "";
  if (month && !isMonthKey(month)) {
    return facebookJson({
      error: "month must be YYYY-MM",
      code: "BAD_MONTH",
      storageConfigured: true,
    }, 400);
  }

  let snapshot;
  try {
    snapshot = buildSnapshot(csvText, { month: month || undefined, now });
  } catch (error) {
    return facebookJson({
      error: error.message || "That file could not be read as a Meta Business Suite CSV.",
      code: "PARSE_FAILED",
      storageConfigured: true,
    }, 400);
  }

  if (!snapshot.summary?.postCount) {
    return facebookJson({
      error: "No valid posts were found in that CSV.",
      code: "NO_POSTS",
      storageConfigured: true,
    }, 400);
  }

  try {
    await env.DASHBOARD_KV.put(facebookKvKey(snapshot.month), JSON.stringify(snapshot));
  } catch {
    return facebookJson({
      error: "The Facebook snapshot could not be saved. Try the upload again.",
      code: "KV_WRITE_FAILED",
      storageConfigured: true,
    }, 500);
  }

  return facebookJson({ ...snapshot, storageConfigured: true });
}

function parseMonth(value, now) {
  if (value == null || value === "") {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "2-digit",
    }).formatToParts(now);
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    return { value: `${year}-${month}` };
  }
  const raw = String(value).trim();
  if (!isMonthKey(raw)) return { error: "month must be YYYY-MM" };
  return { value: raw };
}

async function readStaticSnapshot(request, env, month) {
  if (!env?.ASSETS?.fetch) return null;
  const assetUrl = new URL(`/rojesh/monthly-dashboard/data/facebook-${month}.json`, request.url);
  let response;
  try {
    response = await env.ASSETS.fetch(new Request(assetUrl, { method: "GET" }));
  } catch {
    return null;
  }
  if (!response?.ok) return null;
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) return null;
  try {
    const payload = await response.json();
    if (!payload || payload.month !== month || !payload.summary) return null;
    return payload;
  } catch {
    return null;
  }
}

async function readUpload(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (type.includes("multipart/form-data")) {
    let form;
    try {
      form = await request.formData();
    } catch {
      const error = new Error("The uploaded form could not be read.");
      error.status = 400;
      error.code = "BAD_UPLOAD";
      throw error;
    }
    const file = form.get("file") || form.get("csv") || form.get("upload");
    const monthField = form.get("month");
    const month = typeof monthField === "string" ? monthField.trim() : "";
    if (typeof file === "string") {
      return { csvText: file, month };
    }
    if (file && typeof file.text === "function") {
      if (typeof file.size === "number" && file.size > MAX_UPLOAD_BYTES) {
        const error = new Error("That CSV is larger than 10 MB. Export a smaller date range and try again.");
        error.status = 413;
        error.code = "TOO_LARGE";
        throw error;
      }
      return { csvText: await file.text(), month };
    }
    const error = new Error("Attach the Meta Business Suite CSV as the file field.");
    error.status = 400;
    error.code = "MISSING_FILE";
    throw error;
  }

  if (type && !type.includes("text/csv") && !type.includes("text/plain") && !type.includes("application/csv") && !type.includes("application/vnd.ms-excel") && !type.includes("application/octet-stream")) {
    const error = new Error("Upload a Meta Business Suite CSV file.");
    error.status = 415;
    error.code = "UNSUPPORTED_TYPE";
    throw error;
  }

  const csvText = await request.text();
  return { csvText, month: "" };
}

function facebookJson(body, status = 200) {
  return privateJson(body, status, {
    "Cache-Control": "no-store",
    "X-Storage-Configured": body.storageConfigured ? "true" : "false",
  });
}

function byteLength(text) {
  return new TextEncoder().encode(String(text)).length;
}
