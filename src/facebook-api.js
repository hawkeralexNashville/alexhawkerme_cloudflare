/**
 * Facebook snapshot API for the Pages Dashboard.
 *
 * GET  /rojesh/api/facebook?month=YYYY-MM          (Rojesh or create session)
 * GET  /create/api/facebook?month=YYYY-MM
 * POST /create/api/facebook-upload                 (create session only)
 * GET  /create/api/facebook-history?month=YYYY-MM  (create session only)
 * POST /create/api/facebook-restore                (create session only)
 *
 * Live uploads land in the optional DASHBOARD_KV binding. When that
 * binding is missing, reads fall back to the static monthly JSON.
 * Each successful upload keeps the active `facebook:YYYY-MM` key and
 * also writes a history copy. Reads strip revenue-like keys and never
 * return the stored growth-curve object.
 */

import { privateJson } from "./dashboard.js";
import { buildSnapshot, isMonthKey } from "./facebook-csv.js";
import {
  GROWTH_CURVE_KV_KEY,
  HISTORY_KEEP,
  applyFacebookProjection,
  estimateGrowthCurve,
  facebookHistoryIndexKey,
  facebookHistoryKey,
  facebookHistoryPrefix,
  historyRecordFromSnapshot,
  pruneHistoryIndex,
} from "../js/facebook-projection.js";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const KV_MISSING_ERROR = "Facebook CSV uploads need a Cloudflare KV namespace. In the Cloudflare dashboard, open Workers & Pages → alexhawkerme-cloudflare → Settings → Bindings, then add a KV namespace named DASHBOARD_KV.";
const BLOCKED_FACEBOOK_KEY = /earn|monetiz|revenue|stars|\busd\b|\brpm\b|income|payout|growth[_-]?curve/i;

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
        const projected = await withLiveProjection(stored, env, now);
        return facebookJson({ ...sanitizeFacebookPayload(projected), storageConfigured: true });
      }
    } catch {
      // A KV read failure falls through to the static snapshot.
    }
  }

  const fallback = await readStaticSnapshot(request, env, month.value);
  if (fallback) {
    const projected = await withLiveProjection(fallback, env, now);
    return facebookJson({ ...sanitizeFacebookPayload(projected), storageConfigured: configured });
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
    const saved = await persistUpload(env, snapshot, now);
    return facebookJson({ ...sanitizeFacebookPayload(saved), storageConfigured: true });
  } catch {
    return facebookJson({
      error: "The Facebook snapshot could not be saved. Try the upload again.",
      code: "KV_WRITE_FAILED",
      storageConfigured: true,
    }, 500);
  }
}

export async function handleFacebookHistory(request, env, now = new Date()) {
  if (!storageConfigured(env)) {
    return facebookJson({
      error: KV_MISSING_ERROR,
      code: "KV_NOT_CONFIGURED",
      storageConfigured: false,
      uploads: [],
    }, 503);
  }

  const url = new URL(request.url);
  const month = parseMonth(url.searchParams.get("month"), now);
  if (month.error) {
    return facebookJson({ error: month.error, code: "BAD_MONTH", storageConfigured: true, uploads: [] }, 400);
  }

  try {
    const uploads = await listHistory(env, month.value);
    return facebookJson({
      month: month.value,
      uploads: uploads.map(publicHistoryRow),
      storageConfigured: true,
    });
  } catch {
    return facebookJson({
      error: "Upload history could not be loaded.",
      code: "HISTORY_FAILED",
      storageConfigured: true,
      uploads: [],
    }, 500);
  }
}

export async function handleFacebookRestore(request, env, now = new Date()) {
  if (!storageConfigured(env)) {
    return facebookJson({
      error: KV_MISSING_ERROR,
      code: "KV_NOT_CONFIGURED",
      storageConfigured: false,
    }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return facebookJson({
      error: "Send JSON with month and the history key to restore.",
      code: "BAD_JSON",
      storageConfigured: true,
    }, 400);
  }

  const month = String(body?.month || "").trim();
  const key = String(body?.key || "").trim();
  if (!isMonthKey(month)) {
    return facebookJson({
      error: "month must be YYYY-MM",
      code: "BAD_MONTH",
      storageConfigured: true,
    }, 400);
  }
  if (!key.startsWith(facebookHistoryPrefix(month))) {
    return facebookJson({
      error: "That history key does not belong to the selected month.",
      code: "BAD_HISTORY_KEY",
      storageConfigured: true,
    }, 400);
  }

  try {
    const stored = await env.DASHBOARD_KV.get(key, "json");
    const snapshot = stored?.snapshot && typeof stored.snapshot === "object" ? stored.snapshot : stored;
    if (!snapshot || snapshot.month !== month || !snapshot.summary) {
      return facebookJson({
        error: "That upload is no longer in history.",
        code: "NOT_FOUND",
        storageConfigured: true,
      }, 404);
    }
    const restored = await withLiveProjection(snapshot, env, now);
    await env.DASHBOARD_KV.put(facebookKvKey(month), JSON.stringify(restored));
    return facebookJson({ ...sanitizeFacebookPayload(restored), storageConfigured: true, restoredFrom: key });
  } catch {
    return facebookJson({
      error: "That upload could not be restored. Try again.",
      code: "RESTORE_FAILED",
      storageConfigured: true,
    }, 500);
  }
}

async function persistUpload(env, snapshot, now) {
  const uploadedAt = await uniqueHistoryStamp(env, snapshot.month, now);
  const record = historyRecordFromSnapshot(snapshot, uploadedAt);
  await env.DASHBOARD_KV.put(record.key, JSON.stringify(record));
  await writeHistoryIndex(env, snapshot.month, record);

  const curve = await recomputeGrowthCurve(env, now);
  const projected = applyFacebookProjection(cloneSnapshot(snapshot), { now, growthCurve: curve });
  await env.DASHBOARD_KV.put(facebookKvKey(snapshot.month), JSON.stringify(projected));
  return projected;
}

async function uniqueHistoryStamp(env, month, now) {
  const base = now.toISOString();
  let stamp = base;
  for (let n = 1; n < 1000; n += 1) {
    const existing = await env.DASHBOARD_KV.get(facebookHistoryKey(month, stamp));
    if (!existing) return stamp;
    stamp = `${base}-${n}`;
  }
  return `${base}-${Date.now()}`;
}

async function withLiveProjection(snapshot, env, now) {
  const curve = storageConfigured(env) ? await readGrowthCurve(env) : null;
  return applyFacebookProjection(cloneSnapshot(snapshot), { now, growthCurve: curve });
}

async function recomputeGrowthCurve(env, now) {
  const entries = await listAllHistory(env);
  const curve = estimateGrowthCurve(entries, { now });
  await env.DASHBOARD_KV.put(GROWTH_CURVE_KV_KEY, JSON.stringify(curve));
  return curve;
}

async function readGrowthCurve(env) {
  try {
    const stored = await env.DASHBOARD_KV.get(GROWTH_CURVE_KV_KEY, "json");
    return stored && typeof stored === "object" ? stored : null;
  } catch {
    return null;
  }
}

async function writeHistoryIndex(env, month, record) {
  const current = await listHistory(env, month);
  const next = [
    publicHistoryRow(record),
    ...current.filter((entry) => entry.key !== record.key),
  ];
  const { kept, pruned } = pruneHistoryIndex(next, HISTORY_KEEP);
  await env.DASHBOARD_KV.put(facebookHistoryIndexKey(month), JSON.stringify(kept));
  for (const entry of pruned) {
    if (entry.key && entry.key !== record.key) {
      await env.DASHBOARD_KV.delete(entry.key);
    }
  }
}

async function listHistory(env, month) {
  try {
    const indexed = await env.DASHBOARD_KV.get(facebookHistoryIndexKey(month), "json");
    if (Array.isArray(indexed) && indexed.length) {
      return pruneHistoryIndex(indexed, HISTORY_KEEP).kept;
    }
  } catch {
    // Fall through to a prefix list.
  }
  const keys = await listKeys(env, facebookHistoryPrefix(month));
  const rows = [];
  for (const key of keys) {
    try {
      const stored = await env.DASHBOARD_KV.get(key, "json");
      if (stored) rows.push(publicHistoryRow({ ...stored, key }));
    } catch {
      // Skip a damaged history row.
    }
  }
  return pruneHistoryIndex(rows, HISTORY_KEEP).kept;
}

async function listAllHistory(env) {
  const keys = await listKeys(env, "facebook_history:");
  const entries = [];
  for (const key of keys) {
    if (!/^facebook_history:\d{4}-\d{2}:/.test(key)) continue;
    try {
      const stored = await env.DASHBOARD_KV.get(key, "json");
      if (stored) entries.push(stored);
    } catch {
      // Skip a damaged history row.
    }
  }
  return entries;
}

async function listKeys(env, prefix) {
  if (typeof env.DASHBOARD_KV.list !== "function") return [];
  const names = [];
  let cursor;
  for (let page = 0; page < 20; page += 1) {
    const result = await env.DASHBOARD_KV.list({ prefix, cursor, limit: 1000 });
    for (const key of result?.keys || []) {
      if (key?.name) names.push(key.name);
    }
    if (result?.list_complete !== false || !result?.cursor) break;
    cursor = result.cursor;
  }
  return names;
}

function publicHistoryRow(entry) {
  const summary = entry.summary || entry.snapshot?.summary || {};
  const dateRange = entry.dateRange || entry.snapshot?.dateRange || null;
  return {
    key: entry.key || facebookHistoryKey(entry.month, entry.uploadedAt),
    month: entry.month,
    uploadedAt: entry.uploadedAt || entry.updatedAt,
    dateRange,
    postCount: summary.postCount || entry.postCount || 0,
    views: summary.views || entry.views || 0,
  };
}

function cloneSnapshot(snapshot) {
  return JSON.parse(JSON.stringify(snapshot));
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

export function sanitizeFacebookPayload(value) {
  if (Array.isArray(value)) return value.map((item) => sanitizeFacebookPayload(item));
  if (!value || typeof value !== "object") return value;
  const clean = {};
  for (const [key, child] of Object.entries(value)) {
    if (BLOCKED_FACEBOOK_KEY.test(key)) continue;
    clean[key] = sanitizeFacebookPayload(child);
  }
  return clean;
}

function facebookJson(body, status = 200) {
  const clean = sanitizeFacebookPayload(body);
  return privateJson(clean, status, {
    "Cache-Control": "no-store",
    "X-Storage-Configured": clean.storageConfigured ? "true" : "false",
  });
}

function byteLength(text) {
  return new TextEncoder().encode(String(text)).length;
}
