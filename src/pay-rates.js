/**
 * Global Rojesh pay revenue rates for the owner-only /create pages.
 *
 * GET  /create/api/pay-rates
 * PUT  /create/api/pay-rates
 *
 * Stored in DASHBOARD_KV as rojesh_pay_rates. Rates are global, not per month.
 */

import { privateJson } from "./dashboard.js";
import { DEFAULT_RATES, normalizeRates, parseRate, ratesKvKey } from "../js/rojesh-pay.js";

const KV_MISSING_ERROR = "Pay rates need the DASHBOARD_KV binding.";

export function storageConfigured(env) {
  return Boolean(env?.DASHBOARD_KV);
}

function defaultsPayload(env) {
  return {
    ...DEFAULT_RATES,
    storageConfigured: storageConfigured(env),
  };
}

function storedRates(stored) {
  if (!stored || typeof stored !== "object") return { ...DEFAULT_RATES };
  return normalizeRates(stored);
}

export async function handlePayRatesGet(request, env) {
  if (!storageConfigured(env)) {
    return privateJson(defaultsPayload(env));
  }

  try {
    const stored = await env.DASHBOARD_KV.get(ratesKvKey(), "json");
    if (stored && typeof stored === "object") {
      return privateJson({
        ...storedRates(stored),
        updatedAt: typeof stored.updatedAt === "string" ? stored.updatedAt : null,
        storageConfigured: true,
      });
    }
  } catch {
    return privateJson({
      error: "Pay rates could not be loaded.",
      code: "KV_READ_FAILED",
      storageConfigured: true,
    }, 500);
  }

  return privateJson(defaultsPayload(env));
}

function readRateField(body, key) {
  if (!Object.prototype.hasOwnProperty.call(body, key)) {
    return { error: `${key} is required.` };
  }
  const parsed = parseRate(body[key]);
  if (parsed == null) {
    return { error: `${key} must be a number that is 0 or greater.` };
  }
  return { value: parsed };
}

export async function handlePayRatesPut(request, env, now = new Date()) {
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
    return privateJson({
      error: "Send JSON with nashville, realtn, facebook, and otherIncome.",
      code: "BAD_JSON",
    }, 400);
  }

  if (!body || typeof body !== "object") {
    return privateJson({
      error: "Send JSON with nashville, realtn, facebook, and otherIncome.",
      code: "BAD_JSON",
    }, 400);
  }

  const nashville = readRateField(body, "nashville");
  const realtn = readRateField(body, "realtn");
  const facebook = readRateField(body, "facebook");
  const otherIncome = readRateField(body, "otherIncome");
  const invalid = [nashville, realtn, facebook, otherIncome].find((field) => field.error);
  if (invalid) {
    return privateJson({ error: invalid.error, code: "BAD_RATES" }, 400);
  }

  const record = {
    nashville: nashville.value,
    realtn: realtn.value,
    facebook: facebook.value,
    otherIncome: otherIncome.value,
    updatedAt: now.toISOString(),
  };

  try {
    await env.DASHBOARD_KV.put(ratesKvKey(), JSON.stringify(record));
  } catch {
    return privateJson({
      error: "Pay rates could not be saved.",
      code: "KV_WRITE_FAILED",
      storageConfigured: true,
    }, 500);
  }

  return privateJson({ ...record, storageConfigured: true });
}
