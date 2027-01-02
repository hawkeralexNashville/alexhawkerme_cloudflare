/**
 * Pure pay math for Rojesh Bhattaari.
 *
 * Stretch replaces target. Past stretch there is no cap. Only full
 * increments count. Restriction on Real Tennessee Facebook zeros that
 * page's bonus for the month.
 */

import { applyFacebookProjection, FACEBOOK_BASELINE_VIEWS, projectFacebookMonth } from "./facebook-projection.js";
import { projectBlogMonth } from "./blog-projection.js";

export const TIMEZONE = "America/Chicago";
export const PAYEE_NAME = "Rojesh Bhattaari";
export const BASE_MONTHLY = 1300;
export const BASE_INSTALLMENT = 650;

export const NASHVILLE_GOAL = {
  key: "nashville",
  name: "Nashville To Do blog",
  unit: "pageviews",
  source: "umami",
  ga4Property: "317866979",
  baseline: { views: 135_000 },
  tier1: { views: 150_000, bonus: 65 },
  stretch: { views: 165_000, bonus: 140 },
  overage: { views: 1_000, bonus: 5 },
};

export const REALTN_GOAL = {
  key: "realtn",
  name: "Real Tennessee blog",
  unit: "pageviews",
  source: "umami",
  ga4Property: "550402596",
  baseline: { views: 35_000 },
  tier1: { views: 40_000, bonus: 10 },
  stretch: { views: 45_000, bonus: 20 },
  overage: { views: 1_000, bonus: 2 },
};

export const FACEBOOK_GOAL = {
  key: "facebook",
  name: "Real Tennessee Facebook",
  unit: "views",
  source: "facebook",
  baseline: { views: FACEBOOK_BASELINE_VIEWS },
  tier1: { views: 15_000_000, bonus: 50 },
  stretch: { views: 16_000_000, bonus: 100 },
  overage: { views: 1_000_000, bonus: 50 },
};

export const GOALS = [NASHVILLE_GOAL, REALTN_GOAL, FACEBOOK_GOAL];

export function bonusFor(views, goal) {
  const raw = Number(views);
  const safe = Number.isFinite(raw) ? Math.max(0, raw) : 0;
  const block = goal.overage.views > 0 ? goal.overage.views : 1000;
  if (safe >= goal.stretch.views) {
    const steps = Math.floor((safe - goal.stretch.views) / block);
    return goal.stretch.bonus + steps * goal.overage.bonus;
  }
  if (safe >= goal.tier1.views) return goal.tier1.bonus;
  return 0;
}

export function describeBonus(views, goal) {
  const raw = Number(views);
  const safe = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  const earned = bonusFor(safe, goal);
  let status = "none";
  if (safe >= goal.stretch.views) status = "stretch";
  else if (safe >= goal.tier1.views) status = "tier1";

  const pastStretch = Math.max(0, safe - goal.stretch.views);
  const uncappedBonus = status === "stretch" ? earned - goal.stretch.bonus : 0;
  const block = goal.overage.views > 0 ? goal.overage.views : 1000;
  let next;
  if (status === "none") {
    next = {
      kind: "tier1",
      label: "target",
      views: goal.tier1.views,
      bonus: goal.tier1.bonus,
      viewsNeeded: goal.tier1.views - safe,
    };
  } else if (status === "tier1") {
    next = {
      kind: "stretch",
      label: "stretch",
      views: goal.stretch.views,
      bonus: goal.stretch.bonus,
      viewsNeeded: goal.stretch.views - safe,
    };
  } else {
    const into = pastStretch % block;
    const viewsNeeded = into === 0 ? block : block - into;
    next = {
      kind: "overage",
      label: "next increment",
      views: safe + viewsNeeded,
      bonus: goal.overage.bonus,
      viewsNeeded,
    };
  }

  return { earned, status, pastStretch, uncappedBonus, next, views: safe };
}

export function facebookBonus(views, restricted) {
  if (restricted) {
    return {
      earned: 0,
      status: "restricted",
      pastStretch: 0,
      uncappedBonus: 0,
      next: null,
      views: Math.max(0, Math.round(Number(views) || 0)),
      restricted: true,
    };
  }
  return { ...describeBonus(views, FACEBOOK_GOAL), restricted: false };
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLeapYear(year) {
  return daysInMonth(year, 2) === 29;
}

export function secondPayday(year, month) {
  return month === 2 ? daysInMonth(year, 2) : 30;
}

export function parseMonthKey(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return null;
  const [year, month] = raw.split("-").map(Number);
  return { year, month, key: raw };
}

export function chicagoParts(date) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const bag = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
  };
}

export function currentMonthKey(now = new Date()) {
  const parts = chicagoParts(now);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
}

export function recentMonthKeys(now = new Date(), count = 24) {
  const current = currentMonthKey(now);
  const [year, month] = current.split("-").map(Number);
  const months = [];
  const total = Math.max(1, Math.round(Number(count) || 24));
  for (let i = 0; i < total; i += 1) {
    const date = new Date(Date.UTC(year, month - 1 - i, 1));
    months.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}

export function monthContext(month, now = new Date()) {
  const parsed = parseMonthKey(month);
  if (!parsed) return null;
  const today = chicagoParts(now);
  const current = currentMonthKey(now);
  const isCurrent = parsed.key === current;
  const isFuture = parsed.key > current;
  const days = daysInMonth(parsed.year, parsed.month);
  const daysElapsed = isCurrent ? today.day : isFuture ? 0 : days;
  return {
    month: parsed.key,
    year: parsed.year,
    monthNumber: parsed.month,
    daysInMonth: days,
    daysElapsed,
    todayDay: today.day,
    isCurrent,
    isClosed: parsed.key < current,
    isFuture,
  };
}

export function projectViews(views, context, { daily = null, baselineViews = 0 } = {}) {
  return projectBlogMonth({
    views,
    daily,
    baselineViews,
    context,
  }).projectedViews;
}

export function projectBlogViews(views, context, options = {}) {
  return projectBlogMonth({
    views,
    daily: options.daily ?? null,
    baselineViews: options.baselineViews ?? 0,
    context,
  });
}

export function projectFacebookViews(snapshot, { now = new Date(), growthCurve = null, views = 0, context = null } = {}) {
  if (snapshot && typeof snapshot === "object" && snapshot.summary) {
    const projected = projectFacebookMonth({
      month: snapshot.month,
      posts: snapshot.posts,
      dailyViews: snapshot.dailyViews,
      views: snapshot.summary.views ?? views,
      daysCovered: snapshot.summary.daysCovered,
      daysInMonth: snapshot.summary.daysInMonth,
      updatedAt: snapshot.updatedAt || snapshot.lastUpdated,
      now,
      growthCurve,
    });
    return projected.projectedViews;
  }
  if (snapshot?.summary?.projectedViews != null) {
    return Math.max(0, Math.round(Number(snapshot.summary.projectedViews) || 0));
  }
  return projectViews(views, context);
}

export { applyFacebookProjection, projectFacebookMonth, projectBlogMonth };

export function basePaySchedule(month, now = new Date()) {
  const context = monthContext(month, now);
  if (!context) return null;
  const secondDay = secondPayday(context.year, context.monthNumber);
  const asOfDay = context.isCurrent ? context.todayDay : context.isClosed ? context.daysInMonth : 0;
  const firstDue = asOfDay >= 15;
  const secondDue = asOfDay >= secondDay;
  return {
    monthly: BASE_MONTHLY,
    installment: BASE_INSTALLMENT,
    asOfDay,
    payments: [
      {
        id: "first",
        label: "First payment",
        amount: BASE_INSTALLMENT,
        day: 15,
        due: firstDue,
        status: firstDue ? "due" : "upcoming",
      },
      {
        id: "second",
        label: "Second payment",
        amount: BASE_INSTALLMENT,
        day: secondDay,
        due: secondDue,
        status: secondDue ? "due" : "upcoming",
      },
    ],
    dueSoFar: (firstDue ? BASE_INSTALLMENT : 0) + (secondDue ? BASE_INSTALLMENT : 0),
  };
}

export function propertyPay({ goal, views, projectedViews, restricted = false, projection = null }) {
  const current = goal.key === "facebook"
    ? facebookBonus(views, restricted)
    : describeBonus(views, goal);
  const projected = goal.key === "facebook"
    ? facebookBonus(projectedViews, restricted)
    : describeBonus(projectedViews, goal);
  return {
    key: goal.key,
    name: goal.name,
    views: current.views,
    projectedViews: Math.max(0, Math.round(Number(projectedViews) || 0)),
    earned: current.earned,
    projected: projected.earned,
    status: current.status,
    projectedStatus: projected.status,
    next: current.next,
    restricted: Boolean(restricted && goal.key === "facebook"),
    projection,
  };
}

function facebookProjectionMeta(snapshot, available, context) {
  if (!available) {
    return {
      method: "missing",
      label: "No Facebook data",
      note: "No Facebook data for this month yet.",
    };
  }
  if (snapshot?.summary?.projectionNote) {
    return {
      method: snapshot.summary.projectionMethod || "early-month-blend",
      label: snapshot.summary.projectionLabel || "Early-month blend",
      note: snapshot.summary.projectionNote,
      blendWeight: snapshot.summary.blendWeight,
    };
  }
  if (context?.isClosed) {
    return {
      method: "closed",
      label: "Closed month",
      note: "Closed month: projected views equal the actual total.",
    };
  }
  return {
    method: "early-month-blend",
    label: "Early-month blend",
    note: "Early-month estimate: blends your usual 13M month with the pace of posts that are at least 2 days old. It leans on actual pace as the month fills in.",
  };
}

export function assemblePay({
  month,
  now = new Date(),
  nashvilleViews = 0,
  realtnViews = 0,
  facebookViews = 0,
  facebookRestricted = false,
  facebookAvailable = true,
  facebookSnapshot = null,
  facebookGrowthCurve = null,
  nashvilleDaily = null,
  realtnDaily = null,
} = {}) {
  const context = monthContext(month, now);
  if (!context) return null;
  const base = basePaySchedule(month, now);
  const nashvilleProjection = projectBlogViews(nashvilleViews, context, {
    daily: nashvilleDaily,
    baselineViews: NASHVILLE_GOAL.baseline.views,
  });
  const realtnProjection = projectBlogViews(realtnViews, context, {
    daily: realtnDaily,
    baselineViews: REALTN_GOAL.baseline.views,
  });
  const facebookProjected = facebookSnapshot
    ? projectFacebookViews(facebookSnapshot, { now, growthCurve: facebookGrowthCurve, views: facebookViews, context })
    : projectViews(facebookViews, context, { baselineViews: FACEBOOK_GOAL.baseline.views });

  const nashville = propertyPay({
    goal: NASHVILLE_GOAL,
    views: nashvilleViews,
    projectedViews: nashvilleProjection.projectedViews,
    projection: nashvilleProjection,
  });
  const realtn = propertyPay({
    goal: REALTN_GOAL,
    views: realtnViews,
    projectedViews: realtnProjection.projectedViews,
    projection: realtnProjection,
  });
  const facebook = propertyPay({
    goal: FACEBOOK_GOAL,
    views: facebookAvailable ? facebookViews : 0,
    projectedViews: facebookAvailable ? facebookProjected : 0,
    restricted: facebookRestricted,
    projection: facebookProjectionMeta(facebookSnapshot, facebookAvailable, context),
  });
  if (!facebookAvailable) {
    facebook.available = false;
    facebook.earned = 0;
    facebook.projected = 0;
  } else {
    facebook.available = true;
  }

  const bonusesSoFar = nashville.earned + realtn.earned + facebook.earned;
  const bonusesProjected = nashville.projected + realtn.projected + facebook.projected;
  const totalSoFar = base.dueSoFar + bonusesSoFar;
  const projectedTotal = BASE_MONTHLY + bonusesProjected;
  const closedTotal = BASE_MONTHLY + bonusesSoFar;

  return {
    payee: PAYEE_NAME,
    month: context.month,
    context,
    base,
    properties: { nashville, realtn, facebook },
    bonusesSoFar,
    bonusesProjected,
    totalSoFar,
    projectedTotal,
    closedTotal,
    facebookRestricted: Boolean(facebookRestricted),
    facebookAvailable: Boolean(facebookAvailable),
    isFinal: context.isClosed,
  };
}

export function settingsKvKey(month) {
  return `rojesh_pay_settings:${month}`;
}

export const RATES_KV_KEY = "rojesh_pay_rates";

export const DEFAULT_RATES = {
  nashville: 19.76,
  realtn: 7.41,
  facebook: 205,
  otherIncome: 0,
};

export function ratesKvKey() {
  return RATES_KV_KEY;
}

export function parseRate(value) {
  if (value === "" || value == null) return null;
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw < 0) return null;
  return raw;
}

export function normalizeRates(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return {
    nashville: parseRate(source.nashville) ?? DEFAULT_RATES.nashville,
    realtn: parseRate(source.realtn) ?? DEFAULT_RATES.realtn,
    facebook: parseRate(source.facebook) ?? DEFAULT_RATES.facebook,
    otherIncome: parseRate(source.otherIncome) ?? DEFAULT_RATES.otherIncome,
  };
}

export function ratesAreDefault(rates) {
  const normalized = normalizeRates(rates);
  return (
    normalized.nashville === DEFAULT_RATES.nashville
    && normalized.realtn === DEFAULT_RATES.realtn
    && normalized.facebook === DEFAULT_RATES.facebook
    && normalized.otherIncome === DEFAULT_RATES.otherIncome
  );
}

export function blogRevenue(views, ratePerThousand) {
  const rate = parseRate(ratePerThousand);
  if (rate == null) return 0;
  return (clampViews(views) / 1000) * rate;
}

export function facebookRevenue(views, ratePerMillion) {
  const rate = parseRate(ratePerMillion);
  if (rate == null) return 0;
  return (clampViews(views) / 1_000_000) * rate;
}

export function propertyRevenue(key, views, rates = DEFAULT_RATES) {
  const normalized = normalizeRates(rates);
  if (key === "facebook") return facebookRevenue(views, normalized.facebook);
  if (key === "realtn") return blogRevenue(views, normalized.realtn);
  return blogRevenue(views, normalized.nashville);
}

export function whatIfRevenue({
  nashvilleViews = 0,
  realtnViews = 0,
  facebookViews = 0,
  facebookRestricted = false,
  rates = DEFAULT_RATES,
} = {}) {
  const pay = whatIfPay({
    nashvilleViews,
    realtnViews,
    facebookViews,
    facebookRestricted,
  });
  const normalized = normalizeRates(rates);
  const nashvilleRevenue = blogRevenue(nashvilleViews, normalized.nashville);
  const realtnRevenue = blogRevenue(realtnViews, normalized.realtn);
  const facebookRevenueAmount = facebookRevenue(facebookViews, normalized.facebook);
  const otherIncome = normalized.otherIncome;
  const revenue = nashvilleRevenue + realtnRevenue + facebookRevenueAmount + otherIncome;
  const keep = revenue - pay.total;
  const share = revenue > 0 ? pay.total / revenue : null;
  return {
    ...pay,
    rates: normalized,
    properties: {
      nashville: { ...pay.properties.nashville, revenue: nashvilleRevenue },
      realtn: { ...pay.properties.realtn, revenue: realtnRevenue },
      facebook: { ...pay.properties.facebook, revenue: facebookRevenueAmount },
    },
    otherIncome,
    revenue,
    keep,
    share,
  };
}

export function compareWhatIf(modeled, baseline) {
  const current = modeled || {};
  const previous = baseline || {};
  return {
    revenue: (Number(current.revenue) || 0) - (Number(previous.revenue) || 0),
    rojesh: (Number(current.total) || 0) - (Number(previous.total) || 0),
    keep: (Number(current.keep) || 0) - (Number(previous.keep) || 0),
  };
}

export const WHAT_IF_SLIDERS = {
  nashville: { min: 0, max: 250_000, step: 1_000 },
  realtn: { min: 0, max: 100_000, step: 1_000 },
  facebook: { min: 0, max: 30_000_000, step: 100_000 },
};

export function clampViews(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.round(raw));
}

export function whatIfSliderMax(key, views) {
  const spec = WHAT_IF_SLIDERS[key] || WHAT_IF_SLIDERS.nashville;
  const safe = clampViews(views);
  if (safe <= spec.max) return spec.max;
  return Math.ceil(safe / spec.step) * spec.step;
}

export function whatIfDefaults(pay) {
  if (!pay?.properties) {
    return { nashville: 0, realtn: 0, facebook: 0 };
  }
  return {
    nashville: clampViews(pay.properties.nashville?.projectedViews),
    realtn: clampViews(pay.properties.realtn?.projectedViews),
    facebook: pay.facebookAvailable ? clampViews(pay.properties.facebook?.projectedViews) : 0,
  };
}

export function tierLabel(status) {
  if (status === "restricted") return "Restricted";
  if (status === "stretch") return "Stretch";
  if (status === "tier1") return "Target";
  return "Below target";
}

export function tierReachedLabel(views, goal, { restricted = false } = {}) {
  if (restricted) return "Restricted";
  const safe = clampViews(views);
  if (safe > goal.stretch.views) return "Past Stretch";
  if (safe >= goal.stretch.views) return "Stretch";
  if (safe >= goal.tier1.views) return "Target";
  return "Below target";
}

export function bonusFormula(views, goal, { restricted = false } = {}) {
  if (restricted) return "$0 (restricted)";
  const safe = clampViews(views);
  const block = goal.overage.views > 0 ? goal.overage.views : 1000;
  if (safe >= goal.stretch.views) {
    const steps = Math.floor((safe - goal.stretch.views) / block);
    if (steps <= 0) return `$${goal.stretch.bonus} at ${formatViews(goal.stretch.views)}`;
    return `$${goal.stretch.bonus} + $${goal.overage.bonus} × ${steps} full ${formatBlock(block)}s over ${compactGoal(goal.stretch.views)}`;
  }
  if (safe >= goal.tier1.views) return `$${goal.tier1.bonus} at ${formatViews(goal.tier1.views)}`;
  return `$0 below ${formatViews(goal.tier1.views)}`;
}

export function projectedPayBreakdown(pay) {
  if (!pay?.properties) return null;
  const rows = ["nashville", "realtn", "facebook"].map((key) => {
    const property = pay.properties[key];
    const goal = key === "nashville" ? NASHVILLE_GOAL : key === "realtn" ? REALTN_GOAL : FACEBOOK_GOAL;
    const restricted = Boolean(property.restricted);
    const projectedViews = property.projectedViews;
    return {
      key,
      name: goal.name,
      views: property.views,
      projectedViews,
      tier: tierReachedLabel(projectedViews, goal, { restricted }),
      formula: bonusFormula(projectedViews, goal, { restricted }),
      earned: property.earned,
      projected: property.projected,
      projectionNote: shortProjectionNote(key, property),
      sourceNote: key === "facebook" ? "" : "Umami estimate; payout uses GA4",
      restricted,
    };
  });
  return {
    rows,
    base: BASE_MONTHLY,
    bonuses: pay.bonusesProjected,
    total: pay.projectedTotal,
  };
}

function shortProjectionNote(key, property) {
  if (key !== "facebook") return property.projection?.note || "";
  if (property.projection?.method === "closed") return "Closed month: projected views equal the actual total.";
  if (property.projection?.method === "missing") return "No Facebook data for this month yet.";
  if (property.projection?.method === "learned-growth-curve") {
    return "Learned growth curve from earlier Facebook uploads.";
  }
  return "Early-month blend with the usual 13M month.";
}

function formatViews(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(Number(value) || 0));
}

function formatBlock(block) {
  if (block >= 1_000_000) return `${block / 1_000_000}M`;
  return formatViews(block);
}

function compactGoal(views) {
  if (views >= 1_000_000) return `${views / 1_000_000}M`;
  if (views >= 1000) return `${views / 1000}k`;
  return formatViews(views);
}

export function whatIfPay({
  nashvilleViews = 0,
  realtnViews = 0,
  facebookViews = 0,
  facebookRestricted = false,
} = {}) {
  const nashville = describeBonus(clampViews(nashvilleViews), NASHVILLE_GOAL);
  const realtn = describeBonus(clampViews(realtnViews), REALTN_GOAL);
  const facebook = facebookBonus(clampViews(facebookViews), facebookRestricted);
  const bonuses = nashville.earned + realtn.earned + facebook.earned;
  return {
    properties: {
      nashville: { ...nashville, key: "nashville", name: NASHVILLE_GOAL.name, tier: tierLabel(nashville.status) },
      realtn: { ...realtn, key: "realtn", name: REALTN_GOAL.name, tier: tierLabel(realtn.status) },
      facebook: {
        ...facebook,
        key: "facebook",
        name: FACEBOOK_GOAL.name,
        tier: facebookRestricted ? "Restricted" : tierLabel(facebook.status),
      },
    },
    bonuses,
    base: BASE_MONTHLY,
    total: BASE_MONTHLY + bonuses,
    facebookRestricted: Boolean(facebookRestricted),
  };
}
