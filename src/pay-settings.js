/**
 * Per-month Rojesh pay settings for the owner-only /create pages.
 *
 * GET  /create/api/pay-settings?month=YYYY-MM
 * PUT  /create/api/pay-settings
 *
 * Stored in DASHBOARD_KV as rojesh_pay_settings:YYYY-MM.
 */

import { parseMonthParam, privateJson } from "./dashboard.js";
import { settingsKvKey } from "../js/rojesh-pay.js";

const KV_MISSING_ERROR = "Pay settings need the DASHBOARD_KV binding.";

export function storageConfigured(env) {
  return Boolean(env?.DASHBOARD_KV);
}

export async function handlePaySettingsGet(request, env, now = new Date()) {
  const url = new URL(request.url);
  const parsed = parseMonthParam(url.searchParams.get("month"), now);
  if (parsed.error) {
    return privateJson({ error: parsed.error, code: "BAD_MONTH" }, 400);
  }

  const defaults = {
    month: parsed.month,
    facebookRestricted: false,
    storageConfigured: storageConfigured(env),
  };

  if (!storageConfigured(env)) {
    return privateJson(defaults);
  }

  try {
    const stored = await env.DASHBOARD_KV.get(settingsKvKey(parsed.month), "json");
    if (stored && typeof stored === "object") {
      return privateJson({
        month: parsed.month,
        facebookRestricted: Boolean(stored.facebookRestricted),
        updatedAt: typeof stored.updatedAt === "string" ? stored.updatedAt : null,
        storageConfigured: true,
      });
    }
  } catch {
    return privateJson({
      error: "Pay settings could not be loaded.",
      code: "KV_READ_FAILED",
      storageConfigured: true,
    }, 500);
  }

  return privateJson(defaults);
}

export async function handlePaySettingsPut(request, env, now = new Date()) {
  if (!storageConfigured(env)) {
    return privateJson({
      error: KV_MISSING_ERROR,
      code: "KV_NOT_CONFIGURED",
      storageConfigured: false,
    }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return privateJson({ error: "Send JSON with month and facebookRestricted.", code: "BAD_JSON" }, 400);
  }

  const parsed = parseMonthParam(body?.month, now);
  if (parsed.error) {
    return privateJson({ error: parsed.error, code: "BAD_MONTH" }, 400);
  }
  if (typeof body?.facebookRestricted !== "boolean") {
    return privateJson({
      error: "facebookRestricted must be true or false.",
      code: "BAD_SETTINGS",
    }, 400);
  }

  const record = {
    month: parsed.month,
    facebookRestricted: body.facebookRestricted,
    updatedAt: now.toISOString(),
  };

  try {
    await env.DASHBOARD_KV.put(settingsKvKey(parsed.month), JSON.stringify(record));
  } catch {
    return privateJson({
      error: "Pay settings could not be saved.",
      code: "KV_WRITE_FAILED",
      storageConfigured: true,
    }, 500);
  }

  return privateJson({ ...record, storageConfigured: true });
}
