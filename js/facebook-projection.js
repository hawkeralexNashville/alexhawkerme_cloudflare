/**
 * Real Tennessee Facebook month-end projection.
 *
 * Shared by the Worker CSV summary, the pay page, and Node tests.
 * Blog (Umami) projections stay on the straight-line helper in rojesh-pay.js.
 *
 * Method 1 (default): matured-day pace blended with the 13M baseline.
 * Method 3 (automatic later): learned growth curve, once history is rich enough.
 */

const TIMEZONE = "America/Chicago";

/** Hours a post must age before its publish day can count toward pace. */
export const MATURE_HOURS = 48;

/** Real Tennessee Facebook Baseline marker, reused as the early-month prior. */
export const FACEBOOK_BASELINE_VIEWS = 13_000_000;

/**
 * Blend weight reaches 1 once this many fully mature days are in the export.
 * w = min(1, maturedDays / BLEND_FULL_DAYS). Day 1 → 1/14, day 7 → 0.5, day 14 → 1.
 */
export const BLEND_FULL_DAYS = 14;

/** Learned-curve method still leans on the baseline, but only for the first week. */
export const CURVE_BLEND_DAYS = 7;

/** Keep this many history copies per month; older KV keys are deleted. */
export const HISTORY_KEEP = 20;

/** Age buckets for the cumulative growth curve, in hours. */
export const GROWTH_BUCKETS = [
  { id: "0-12h", minHours: 0, maxHours: 12 },
  { id: "12-24h", minHours: 12, maxHours: 24 },
  { id: "1-2d", minHours: 24, maxHours: 48 },
  { id: "2-3d", minHours: 48, maxHours: 72 },
  { id: "3-5d", minHours: 72, maxHours: 120 },
  { id: "5-7d", minHours: 120, maxHours: 168 },
  { id: "7d+", minHours: 168, maxHours: Infinity },
];

/** A post is treated as mature once it is at least this old. */
export const CURVE_MATURE_HOURS = 168;

/**
 * Switch to the learned curve only after the history is wide enough that a
 * handful of viral posts cannot dominate, and uploads span more than a week.
 */
export const CURVE_MIN_POSTS = 50;
export const CURVE_MIN_UPLOADS = 3;
export const CURVE_MIN_SPAN_DAYS = 7;

/** Floor so a tiny learned fraction cannot explode eventual-view estimates. */
export const MIN_CURVE_FRACTION = 0.05;

export const GROWTH_CURVE_KV_KEY = "facebook_growth_curve";

export function facebookHistoryKey(month, uploadedAt) {
  return `facebook_history:${month}:${uploadedAt}`;
}

export function facebookHistoryPrefix(month) {
  return `facebook_history:${month}:`;
}

export function facebookHistoryIndexKey(month) {
  return `facebook_history_index:${month}`;
}

export function blendWeight(maturedDays, fullDays = BLEND_FULL_DAYS) {
  const days = finiteNumber(maturedDays);
  const span = finiteNumber(fullDays);
  if (!(days > 0) || !(span > 0)) return 0;
  return Math.min(1, days / span);
}

export function ageBucket(ageHours) {
  const age = finiteNumber(ageHours);
  if (!(age >= 0)) return GROWTH_BUCKETS[0];
  return GROWTH_BUCKETS.find((bucket) => age >= bucket.minHours && age < bucket.maxHours)
    || GROWTH_BUCKETS[GROWTH_BUCKETS.length - 1];
}

export function projectionCopy(method) {
  if (method === "closed") {
    return {
      method,
      label: "Closed month",
      note: "Closed month: projected views equal the actual total.",
    };
  }
  if (method === "learned-growth-curve") {
    return {
      method,
      label: "Learned growth curve",
      note: "Learned growth curve: estimates each young post’s eventual views from earlier uploads, then projects month-end from that pace. It still blends lightly with your usual 13M month in the first few days.",
    };
  }
  return {
    method: "early-month-blend",
    label: "Early-month blend",
    note: "Early-month estimate: blends your usual 13M month with the pace of posts that are at least 2 days old. It leans on actual pace as the month fills in.",
  };
}

export function projectFacebookMonth({
  month,
  posts,
  dailyViews,
  views,
  daysCovered,
  daysInMonth,
  updatedAt,
  now = new Date(),
  growthCurve = null,
} = {}) {
  const actual = Math.max(0, Math.round(finiteNumber(views)));
  const monthDays = positiveInt(daysInMonth) || daysInMonthKey(month) || 0;
  const covered = Math.max(0, Math.round(finiteNumber(daysCovered)));
  const asOf = parseTime(updatedAt) || (now instanceof Date ? now : new Date(now));
  const clock = now instanceof Date ? now : new Date(now);
  const rows = normalizePosts(posts, dailyViews);

  if (isClosedMonth({ month, daysCovered: covered, daysInMonth: monthDays, updatedAt: asOf, now: clock })) {
    return finishProjection({
      projectedViews: actual,
      method: "closed",
      maturedDays: maturedDayCount(rows, asOf),
      blendWeight: 1,
      paceViews: actual,
    });
  }

  if (curveIsReady(growthCurve) && rows.length) {
    return projectWithCurve({
      rows,
      actual,
      covered,
      monthDays,
      asOf,
      growthCurve,
    });
  }

  return projectWithBlend({
    rows,
    actual,
    monthDays,
    asOf,
  });
}

export function applyFacebookProjection(snapshot, { now = new Date(), growthCurve = null } = {}) {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const summary = snapshot.summary && typeof snapshot.summary === "object" ? snapshot.summary : {};
  const projection = projectFacebookMonth({
    month: snapshot.month,
    posts: snapshot.posts,
    dailyViews: snapshot.dailyViews,
    views: summary.views,
    daysCovered: summary.daysCovered,
    daysInMonth: summary.daysInMonth,
    updatedAt: snapshot.updatedAt || snapshot.lastUpdated,
    now,
    growthCurve,
  });
  snapshot.summary = {
    ...summary,
    projectedViews: projection.projectedViews,
    projectionMethod: projection.method,
    projectionLabel: projection.label,
    projectionNote: projection.note,
    maturedDays: projection.maturedDays,
    blendWeight: projection.blendWeight,
  };
  return snapshot;
}

export function curveIsReady(curve) {
  if (!curve || typeof curve !== "object") return false;
  if (curve.ready === true) return true;
  const posts = finiteNumber(curve.postCount);
  const uploads = finiteNumber(curve.uploadCount);
  const span = finiteNumber(curve.spanDays);
  return posts >= CURVE_MIN_POSTS && uploads >= CURVE_MIN_UPLOADS && span >= CURVE_MIN_SPAN_DAYS;
}

export function estimateGrowthCurve(historyEntries, { now = new Date() } = {}) {
  const entries = Array.isArray(historyEntries) ? historyEntries.filter(Boolean) : [];
  const uploadTimes = entries
    .map((entry) => parseTime(entry.uploadedAt || entry.updatedAt))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const uploadCount = uploadTimes.length;
  const spanDays = uploadCount >= 2
    ? (uploadTimes[uploadCount - 1] - uploadTimes[0]) / 86_400_000
    : 0;

  const byPost = new Map();
  for (const entry of entries) {
    const uploadedAt = parseTime(entry.uploadedAt || entry.updatedAt);
    if (!uploadedAt) continue;
    for (const post of entry.posts || []) {
      const key = postKey(post);
      if (!key) continue;
      const published = parseTime(post.publishTime);
      if (!published) continue;
      const views = Math.max(0, finiteNumber(post.views));
      const ageHours = (uploadedAt - published) / 3_600_000;
      if (!Number.isFinite(ageHours) || ageHours < 0) continue;
      const list = byPost.get(key) || [];
      list.push({ ageHours, views, uploadedAt: uploadedAt.getTime() });
      byPost.set(key, list);
    }
  }

  const samples = Object.fromEntries(GROWTH_BUCKETS.map((bucket) => [bucket.id, []]));
  let postCount = 0;

  for (const observations of byPost.values()) {
    if (observations.length < 2) continue;
    const mature = observations
      .filter((row) => row.ageHours >= CURVE_MATURE_HOURS && row.views > 0)
      .sort((a, b) => b.ageHours - a.ageHours || b.uploadedAt - a.uploadedAt)[0];
    if (!mature) continue;
    let usedYoung = false;
    for (const row of observations) {
      if (row.ageHours >= CURVE_MATURE_HOURS) continue;
      const bucket = ageBucket(row.ageHours);
      if (bucket.id === "7d+") continue;
      const fraction = row.views / mature.views;
      if (!Number.isFinite(fraction) || fraction < 0) continue;
      samples[bucket.id].push(Math.min(1, fraction));
      usedYoung = true;
    }
    if (usedYoung) postCount += 1;
  }

  const buckets = {};
  for (const bucket of GROWTH_BUCKETS) {
    const values = samples[bucket.id];
    buckets[bucket.id] = {
      medianFraction: bucket.id === "7d+" ? 1 : median(values),
      sampleCount: bucket.id === "7d+" ? 0 : values.length,
    };
  }

  const ready = postCount >= CURVE_MIN_POSTS
    && uploadCount >= CURVE_MIN_UPLOADS
    && spanDays >= CURVE_MIN_SPAN_DAYS;

  return {
    updatedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
    uploadCount,
    spanDays: Math.round(spanDays * 100) / 100,
    postCount,
    ready,
    buckets,
  };
}

export function pruneHistoryIndex(entries, keep = HISTORY_KEEP) {
  const list = Array.isArray(entries) ? entries.filter((entry) => entry && entry.key) : [];
  const sorted = [...list].sort((a, b) => String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || "")));
  const limit = Math.max(0, Math.round(finiteNumber(keep)));
  return {
    kept: sorted.slice(0, limit),
    pruned: sorted.slice(limit),
  };
}

export function historyRecordFromSnapshot(snapshot, uploadedAt) {
  const stamp = uploadedAt || snapshot?.updatedAt || new Date().toISOString();
  return {
    key: facebookHistoryKey(snapshot.month, stamp),
    month: snapshot.month,
    uploadedAt: stamp,
    updatedAt: snapshot.updatedAt || stamp,
    dateRange: snapshot.dateRange || null,
    summary: snapshot.summary || null,
    posts: historyPosts(snapshot),
    snapshot,
  };
}

export function historyPosts(snapshot) {
  if (Array.isArray(snapshot?.posts) && snapshot.posts.length) {
    return snapshot.posts.map((post) => ({
      id: post.id || "",
      permalink: post.permalink || "",
      publishTime: post.publishTime || "",
      views: Math.max(0, Math.round(finiteNumber(post.views))),
    }));
  }
  return (snapshot?.topPosts || []).map((post) => ({
    id: post.id || "",
    permalink: post.permalink || "",
    publishTime: post.publishTime || "",
    views: Math.max(0, Math.round(finiteNumber(post.views))),
  }));
}

function projectWithBlend({ rows, actual, monthDays, asOf }) {
  const { maturedDays, maturedViews, immatureViews } = splitMaturity(rows, asOf);
  const weight = blendWeight(maturedDays);
  let paceViews = FACEBOOK_BASELINE_VIEWS;
  if (maturedDays > 0 && monthDays > 0) {
    paceViews = (maturedViews / maturedDays) * monthDays + immatureViews;
  }
  const blended = weight * paceViews + (1 - weight) * FACEBOOK_BASELINE_VIEWS;
  return finishProjection({
    projectedViews: Math.max(actual, safeRound(blended, FACEBOOK_BASELINE_VIEWS)),
    method: "early-month-blend",
    maturedDays,
    blendWeight: weight,
    paceViews: safeRound(paceViews, actual),
  });
}

function projectWithCurve({ rows, actual, covered, monthDays, asOf, growthCurve }) {
  let equivalent = 0;
  for (const post of rows) {
    equivalent += eventualViews(post, asOf, growthCurve);
  }
  const days = covered > 0 ? covered : Math.max(1, uniqueDates(rows).length);
  const paceViews = days > 0 && monthDays > 0 ? (equivalent / days) * monthDays : equivalent;
  const weight = blendWeight(days, CURVE_BLEND_DAYS);
  const blended = weight * paceViews + (1 - weight) * FACEBOOK_BASELINE_VIEWS;
  return finishProjection({
    projectedViews: Math.max(actual, safeRound(blended, FACEBOOK_BASELINE_VIEWS)),
    method: "learned-growth-curve",
    maturedDays: maturedDayCount(rows, asOf),
    blendWeight: weight,
    paceViews: safeRound(paceViews, actual),
  });
}

function eventualViews(post, asOf, curve) {
  const views = Math.max(0, finiteNumber(post.views));
  const published = parseTime(post.publishTime);
  if (!published || !asOf) return views;
  const ageHours = (asOf - published) / 3_600_000;
  if (!(ageHours >= 0) || ageHours >= CURVE_MATURE_HOURS) return views;
  const bucket = ageBucket(ageHours);
  const fraction = finiteNumber(curve?.buckets?.[bucket.id]?.medianFraction);
  const safeFraction = Math.max(MIN_CURVE_FRACTION, Math.min(1, fraction > 0 ? fraction : MIN_CURVE_FRACTION));
  if (!(safeFraction > 0)) return views;
  return views / safeFraction;
}

function finishProjection({ projectedViews, method, maturedDays, blendWeight: weight, paceViews }) {
  const copy = projectionCopy(method);
  return {
    projectedViews: Math.max(0, safeRound(projectedViews, 0)),
    method: copy.method,
    label: copy.label,
    note: copy.note,
    maturedDays: Math.max(0, Math.round(finiteNumber(maturedDays))),
    blendWeight: clamp01(weight),
    paceViews: Math.max(0, safeRound(paceViews, 0)),
  };
}

function isClosedMonth({ month, daysCovered, daysInMonth, updatedAt, now }) {
  const current = chicagoMonthKey(now);
  if (month && current && month < current) return true;
  if (!(daysInMonth > 0) || daysCovered < daysInMonth) return false;
  const matureAt = monthEndPlusHours(month, MATURE_HOURS);
  if (!matureAt || !updatedAt) return false;
  return updatedAt.getTime() >= matureAt.getTime();
}

function splitMaturity(rows, asOf) {
  const byDate = new Map();
  for (const post of rows) {
    const date = post.date || String(post.publishTime || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const bucket = byDate.get(date) || [];
    bucket.push(post);
    byDate.set(date, bucket);
  }
  let maturedDays = 0;
  let maturedViews = 0;
  let immatureViews = 0;
  for (const [date, dayPosts] of byDate) {
    const views = dayPosts.reduce((total, post) => total + Math.max(0, finiteNumber(post.views)), 0);
    if (dayIsFullyMature(date, asOf)) {
      maturedDays += 1;
      maturedViews += views;
    } else {
      immatureViews += views;
    }
  }
  return { maturedDays, maturedViews, immatureViews };
}

function maturedDayCount(rows, asOf) {
  return splitMaturity(rows, asOf).maturedDays;
}

function dayIsFullyMature(date, asOf) {
  if (!asOf) return false;
  const end = chicagoDayEnd(date);
  if (!end) return false;
  return asOf.getTime() >= end.getTime() + MATURE_HOURS * 3_600_000;
}

function normalizePosts(posts, dailyViews) {
  if (Array.isArray(posts) && posts.length) {
    return posts.map((post) => ({
      id: post.id || "",
      permalink: post.permalink || "",
      publishTime: post.publishTime || "",
      date: post.date || String(post.publishTime || "").slice(0, 10),
      views: Math.max(0, finiteNumber(post.views)),
    }));
  }
  if (!Array.isArray(dailyViews)) return [];
  return dailyViews
    .filter((day) => day && /^\d{4}-\d{2}-\d{2}$/.test(day.date))
    .map((day) => ({
      id: "",
      permalink: "",
      publishTime: `${day.date}T12:00:00-06:00`,
      date: day.date,
      views: Math.max(0, finiteNumber(day.views)),
    }));
}

function uniqueDates(rows) {
  return [...new Set(rows.map((post) => post.date).filter(Boolean))];
}

function postKey(post) {
  const id = String(post?.id || "").trim();
  if (id) return `id:${id}`;
  const permalink = String(post?.permalink || "").trim();
  if (permalink) return `url:${permalink}`;
  return "";
}

function monthEndPlusHours(month, hours) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ""))) return null;
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const end = chicagoDayEnd(`${month}-${String(lastDay).padStart(2, "0")}`);
  if (!end) return null;
  return new Date(end.getTime() + hours * 3_600_000);
}

function daysInMonthKey(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ""))) return 0;
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

function chicagoMonthKey(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return year && month ? `${year}-${month}` : "";
}

function chicagoDayEnd(date) {
  const next = nextDate(date);
  if (!next) return null;
  return chicagoLocalToUtc(next, 0, 0, 0);
}

function chicagoLocalToUtc(date, hour, minute, second) {
  const match = String(date || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  let utc = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let pass = 0; pass < 4; pass += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(utc)).map((part) => [part.type, part.value]));
    const shown = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const target = Date.UTC(year, month - 1, day, hour, minute, second);
    const delta = target - shown;
    if (delta === 0) break;
    utc += delta;
  }
  return new Date(utc);
}

function nextDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return "";
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function parseTime(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (value == null || value === "") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function median(values) {
  const list = (values || []).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!list.length) return 0;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function positiveInt(value) {
  const number = Math.round(finiteNumber(value));
  return number > 0 ? number : 0;
}

function safeRound(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return Math.max(0, Math.round(finiteNumber(fallback)));
  return Math.round(number);
}

function clamp01(value) {
  const number = finiteNumber(value);
  if (number <= 0) return 0;
  if (number >= 1) return 1;
  return Math.round(number * 1000) / 1000;
}
