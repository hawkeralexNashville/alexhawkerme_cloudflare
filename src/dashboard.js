/**
 * Phase 1 monthly dashboard API for /rojesh/api/dashboard.
 *
 * Live stats come from Umami Cloud for Nashville To Do and Real Tennessee.
 * WordPress supplies post titles and categories. Real Tennessee Facebook
 * is a manual Meta export rendered by the page from static JSON. Its bonus
 * uses the same stretch-replaces-tier-1 rule, tracked separately from the blogs.
 *
 * Each goal pays on its own. Reaching stretch replaces tier 1 (they do not
 * stack). Past stretch, the bonus keeps going:
 *   Nashville To Do: 150,000 → +$65, 165,000 → +$140, then +$5 per extra 1,000
 *   Real Tennessee:   40,000 → +$10,  45,000 → +$20, then +$2 per extra 1,000
 *   Facebook views: 15,000,000 → +$50, 16,000,000 → +$100, then +$50 per extra 1,000,000
 */

import { projectBlogMonth } from "../js/blog-projection.js";

const TIMEZONE = "America/Chicago";
const UMAMI_ORIGIN = "https://api.umami.is";
const UMAMI_TTL_SECONDS = 15 * 60;
const WP_TTL_SECONDS = 60 * 60;
const QUERY_BUCKET_MS = 10 * 60 * 1000;
const POST_BATCH_SIZE = 20;
const TOP_POSTS = 20;
const TOP_CATEGORIES = 8;

export function isUncategorizedCategory(category) {
  const name = String(category?.name || "").trim().toLowerCase();
  const slug = String(category?.slug || "").trim().toLowerCase();
  return name === "uncategorized" || slug === "uncategorized";
}

export const SITES = [
  {
    key: "nashville",
    name: "Nashville To Do",
    origin: "https://nashvilletodo.com",
    websiteId: "592e7d83-2bd9-4187-85a3-cadf8cd46973",
    goal: {
      baseline: { views: 135_000 },
      tier1: { views: 150_000, bonus: 65 },
      stretch: { views: 165_000, bonus: 140 },
      overage: { views: 1_000, bonus: 5 },
    },
  },
  {
    key: "realtn",
    name: "Real Tennessee",
    origin: "https://realtennesseelife.com",
    websiteId: "6a9def7a-9963-4772-9557-d241a509bd12",
    goal: {
      baseline: { views: 35_000 },
      tier1: { views: 40_000, bonus: 10 },
      stretch: { views: 45_000, bonus: 20 },
      overage: { views: 1_000, bonus: 2 },
    },
  },
];

export const FACEBOOK_GOAL = {
  baseline: { views: 13_000_000 },
  tier1: { views: 15_000_000, bonus: 50 },
  stretch: { views: 16_000_000, bonus: 100 },
  overage: { views: 1_000_000, bonus: 50 },
};

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201A",
  ldquo: "\u201C",
  rdquo: "\u201D",
  bdquo: "\u201E",
  hellip: "\u2026",
  bull: "\u2022",
  middot: "\u00B7",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
  times: "\u00D7",
  divide: "\u00F7",
  laquo: "\u00AB",
  raquo: "\u00BB",
  frac12: "\u00BD",
  frac14: "\u00BC",
  frac34: "\u00BE",
  deg: "\u00B0",
  plusmn: "\u00B1",
  euro: "\u20AC",
  pound: "\u00A3",
  yen: "\u00A5",
  cent: "\u00A2",
};

const EXCLUDED_ROOTS = new Set([
  "category",
  "tag",
  "page",
  "author",
  "search",
  "feed",
  "comments",
  "wp-admin",
  "wp-content",
  "wp-includes",
  "wp-json",
  "wp-login.php",
  "xmlrpc.php",
  "robots.txt",
  "favicon.ico",
  "sitemap.xml",
  "sitemap_index.xml",
  "ads.txt",
  "cdn-cgi",
  "wp-cron.php",
  "embed",
  "amp",
]);

const NON_POST_SLUGS = new Set([
  "about",
  "about-us",
  "contact",
  "contact-us",
  "privacy",
  "privacy-policy",
  "terms",
  "terms-of-service",
  "terms-of-use",
  "sample-page",
  "home",
  "blog",
  "newsletter",
  "subscribe",
  "advertise",
  "shop",
  "cart",
  "checkout",
  "account",
  "login",
  "register",
  "sitemap",
]);

const SMALL_WORDS = new Set([
  "a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "the", "to", "vs", "via",
]);

export function privateJson(body, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "CDN-Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    Vary: "Cookie",
  });
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (value != null) headers.set(key, String(value));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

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

export function paceStatus(site, data) {
  const views = Math.max(0, Math.round(num(site?.stats?.pageviews ?? site?.pageviews)));
  const projected = Math.max(0, Math.round(num(site?.projectedPageviews)));
  const target = Number(site?.goal?.tier1?.views) || 0;
  const stretch = Number(site?.goal?.stretch?.views) || 0;
  const progress = Math.min(1, Math.max(0, Number(data?.monthProgress) || 0));

  if (stretch > 0 && views >= stretch) return { label: "Stretch hit", tone: "hot" };
  if (!data?.isCurrent) {
    if (target > 0 && views >= target) return { label: "Target hit", tone: "good" };
    return { label: "Month closed", tone: "quiet" };
  }
  if (target > 0 && views >= target) {
    const stretchLine = stretch * progress;
    if (projected >= stretch || views >= stretchLine) return { label: "On stretch pace", tone: "good" };
    return { label: "Behind stretch pace", tone: "warn" };
  }
  const targetLine = target * progress;
  if (projected >= target || views >= targetLine) return { label: "On target pace", tone: "good" };
  return { label: "Behind target pace", tone: "warn" };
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
      views: goal.tier1.views,
      bonus: goal.tier1.bonus,
      viewsNeeded: goal.tier1.views - safe,
    };
  } else if (status === "tier1") {
    next = {
      kind: "stretch",
      views: goal.stretch.views,
      bonus: goal.stretch.bonus,
      viewsNeeded: goal.stretch.views - safe,
    };
  } else {
    const into = pastStretch % block;
    const viewsNeeded = into === 0 ? block : block - into;
    next = {
      kind: "overage",
      views: safe + viewsNeeded,
      bonus: goal.overage.bonus,
      viewsNeeded,
    };
  }

  return { earned, status, pastStretch, uncappedBonus, next };
}

export function decodeHtmlEntities(value) {
  const source = typeof value === "string" ? value : "";
  if (!source.includes("&")) return source;
  let current = source;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = current.replace(/&(#(?:x|X)[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (entity, body) => {
      if (body[0] === "#") {
        const hex = body[1] === "x" || body[1] === "X";
        const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
        if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return entity;
        if (code >= 0xd800 && code <= 0xdfff) return entity;
        return String.fromCodePoint(code);
      }
      const named = body.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, named) ? NAMED_ENTITIES[named] : entity;
    });
    if (next === current) break;
    current = next;
  }
  return current;
}

export function plainText(value) {
  const raw = value && typeof value === "object" && "rendered" in value ? value.rendered : value;
  return decodeHtmlEntities(typeof raw === "string" ? raw : "")
    .replace(/<[^>]*>/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizePostPath(raw) {
  if (typeof raw !== "string") return "";
  let value = raw.trim();
  if (!value || value === "/") return "";
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      return "";
    }
  }
  value = value.split("#")[0].split("?")[0];
  if (!value || value === "/") return "";
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw path when a percent sequence is unfinished.
  }
  if (!value.startsWith("/")) value = `/${value}`;
  value = value.replace(/\/{2,}/g, "/");
  if (value.length > 1 && value.endsWith("/")) value = value.slice(0, -1);
  return value.toLowerCase();
}

export function isLikelyPostPath(raw) {
  const path = normalizePostPath(raw);
  if (!path) return false;
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0 || segments.length > 2) return false;
  const first = segments[0];
  if (first.startsWith("wp-") || EXCLUDED_ROOTS.has(first)) return false;
  if (segments.some((segment) => ["feed", "embed", "amp", "trackback", "attachment"].includes(segment))) {
    return false;
  }
  if (segments.some((segment) => /\.[a-z0-9]{1,8}$/i.test(segment))) return false;
  if (segments.some((segment) => !/^[a-z0-9][a-z0-9-_]*$/i.test(segment))) return false;
  const slug = segments[segments.length - 1];
  if (NON_POST_SLUGS.has(slug)) return false;
  return true;
}

export function slugFromPath(path) {
  const segments = String(path || "").split("/").filter(Boolean);
  return segments.length ? segments[segments.length - 1] : "";
}

export function titleFromSlug(slug) {
  const words = String(slug || "").split(/[-_]+/).filter(Boolean);
  if (words.length === 0) return "Untitled post";
  return words
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && index < words.length - 1 && SMALL_WORDS.has(lower)) return lower;
      if (/^\d+$/.test(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

export function chicagoParts(date) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const bag = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  let hour = Number(bag.hour);
  if (hour === 24) hour = 0;
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour,
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
}

function chicagoOffsetMs(date) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    timeZoneName: "shortOffset",
    hour: "2-digit",
  });
  const name = fmt.formatToParts(date).find((part) => part.type === "timeZoneName")?.value || "GMT";
  const match = name.match(/(?:GMT|UTC)([+-])(\d{1,2})(?::(\d{2}))?/i);
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  const minutes = Number(match[2]) * 60 + Number(match[3] || 0);
  return sign * minutes * 60 * 1000;
}

export function zonedMidnightUtc(year, month, day) {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const first = chicagoOffsetMs(new Date(guess));
  let utc = guess - first;
  const second = chicagoOffsetMs(new Date(utc));
  if (second !== first) utc = guess - second;
  return utc;
}

export function currentMonthKey(now) {
  const parts = chicagoParts(now);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
}

export function monthLabel(month) {
  const [year, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, m - 1, 1)));
}

function daysInCalendarMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function monthStart(year, month) {
  return zonedMidnightUtc(year, month, 1);
}

function nextMonthStart(year, month) {
  if (month === 12) return zonedMidnightUtc(year + 1, 1, 1);
  return zonedMidnightUtc(year, month + 1, 1);
}

export function monthRange(month, now) {
  const [year, m] = month.split("-").map(Number);
  const startAt = monthStart(year, m);
  const nextStart = nextMonthStart(year, m);
  const parts = chicagoParts(now);
  const isCurrent = month === currentMonthKey(now);
  const monthMs = nextStart - startAt;
  const elapsedMs = isCurrent ? Math.min(Math.max(now.getTime() - startAt, 0), monthMs) : monthMs;
  return {
    month,
    label: monthLabel(month),
    startAt,
    endAt: isCurrent ? now.getTime() : nextStart - 1,
    nextStart,
    isCurrent,
    daysInMonth: daysInCalendarMonth(year, m),
    today: isCurrent ? parts.day : daysInCalendarMonth(year, m),
    monthMs,
    elapsedMs,
  };
}

export function queryEndAt(range, now) {
  if (!range.isCurrent) return range.endAt;
  const floored = Math.floor(now.getTime() / QUERY_BUCKET_MS) * QUERY_BUCKET_MS;
  if (floored <= range.startAt) return now.getTime();
  return floored;
}

export function parseMonthParam(value, now) {
  const current = currentMonthKey(now);
  if (value == null || value === "") return { month: current };
  const raw = String(value).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    return { error: "month must be YYYY-MM" };
  }
  const [year, month] = raw.split("-").map(Number);
  if (year < 2020 || year > 2100) return { error: "month is out of range" };
  const [currentYear, currentMonth] = current.split("-").map(Number);
  if (year > currentYear || (year === currentYear && month > currentMonth)) {
    return { error: "month is in the future" };
  }
  return { month: raw };
}

export function projectPageviews(pageviews, range, { daily = null, baselineViews = 0 } = {}) {
  return projectBlogMonth({
    views: pageviews,
    daily,
    baselineViews,
    context: {
      isCurrent: Boolean(range?.isCurrent),
      todayDay: range?.today,
      daysInMonth: range?.daysInMonth,
    },
  }).projectedViews;
}

export function dailyAverage(pageviews, range) {
  const views = Math.max(0, Math.round(num(pageviews)));
  const days = range.isCurrent ? range.elapsedMs / 86_400_000 : range.daysInMonth;
  if (!(days > 0)) return views;
  return Math.round(views / days);
}

export function dateKeyFromPoint(value) {
  if (typeof value === "number" || (typeof value === "string" && /^\d{12,}$/.test(value))) {
    const parts = chicagoParts(new Date(Number(value)));
    if (!parts.year) return "";
    return isoDate(parts.year, parts.month, parts.day);
  }
  const match = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}

export function buildDailySeries(series, range) {
  const pageviews = indexPoints(series?.pageviews);
  const sessions = indexPoints(series?.sessions);
  const days = [];
  for (let day = 1; day <= range.daysInMonth; day += 1) {
    const date = isoDate(Number(range.month.slice(0, 4)), Number(range.month.slice(5)), day);
    const future = range.isCurrent && day > range.today;
    days.push({
      date,
      pageviews: future ? null : pageviews.get(date) || 0,
      sessions: future ? null : sessions.get(date) || 0,
      future,
    });
  }
  return days;
}

export function buildSiteReport({ site, stats, series, metrics, wpPosts, wpCategories, range }) {
  const safeStats = {
    pageviews: count(stats?.pageviews),
    visitors: count(stats?.visitors),
    visits: count(stats?.visits),
    bounces: count(stats?.bounces),
    totaltime: count(stats?.totaltime),
  };
  const daily = buildDailySeries(series, range);
  const projection = projectBlogMonth({
    views: safeStats.pageviews,
    daily,
    baselineViews: site.goal?.baseline?.views,
    context: {
      isCurrent: range.isCurrent,
      todayDay: range.today,
      daysInMonth: range.daysInMonth,
    },
  });
  const projectedPageviews = projection.projectedViews;
  const bonus = describeBonus(safeStats.pageviews, site.goal);
  const posts = rankPosts({ site, metrics, wpPosts, wpCategories, pageviews: safeStats.pageviews });
  return {
    key: site.key,
    name: site.name,
    url: site.origin,
    goal: site.goal,
    available: true,
    stats: safeStats,
    dailyAverage: dailyAverage(safeStats.pageviews, range),
    projectedPageviews,
    projectionMethod: projection.method,
    projectionLabel: projection.label,
    projectionNote: projection.note,
    blendWeight: projection.blendWeight,
    completedDays: projection.completedDays,
    bonus: {
      ...bonus,
      projected: bonusFor(projectedPageviews, site.goal),
    },
    daily,
    posts,
    categories: aggregateCategories(posts.filter((post) => post.matched), safeStats.pageviews),
  };
}

export function assembleDashboard({ reports, range, queryEnd, generatedAt, warnings }) {
  const live = reports.filter((site) => site.available);
  const sum = (pick) => live.reduce((total, site) => total + pick(site), 0);
  return {
    month: range.month,
    label: range.label,
    timezone: TIMEZONE,
    generatedAt: generatedAt.toISOString(),
    dataThrough: new Date(queryEnd).toISOString(),
    isCurrent: range.isCurrent,
    early: range.isCurrent && range.elapsedMs < 86_400_000,
    daysInMonth: range.daysInMonth,
    daysElapsed: range.isCurrent ? round2(range.elapsedMs / 86_400_000) : range.daysInMonth,
    monthProgress: range.isCurrent && range.monthMs ? round4(range.elapsedMs / range.monthMs) : 1,
    window: { startAt: range.startAt, endAt: queryEnd },
    summary: {
      pageviews: sum((site) => site.stats.pageviews),
      visitors: sum((site) => site.stats.visitors),
      earnedBonus: sum((site) => site.bonus.earned),
      projectedPageviews: sum((site) => site.projectedPageviews),
      projectedBonus: sum((site) => site.bonus.projected),
    },
    sites: reports,
    warnings,
  };
}

const BLOCKED_DASHBOARD_KEY = /earn|monetiz|revenue|stars|\busd\b|\brpm\b|income|payout|bonus/i;

export function viewsOnlyDashboard(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const clone = JSON.parse(JSON.stringify(payload));
  if (clone.summary && typeof clone.summary === "object") {
    delete clone.summary.earnedBonus;
    delete clone.summary.projectedBonus;
  }
  if (Array.isArray(clone.sites)) {
    for (const site of clone.sites) {
      if (!site || typeof site !== "object") continue;
      delete site.bonus;
      if (site.goal && typeof site.goal === "object") site.goal = viewsOnlyGoal(site.goal);
    }
  }
  return stripBlockedDashboardKeys(clone);
}

function viewsOnlyGoal(goal) {
  const next = {};
  for (const [key, value] of Object.entries(goal)) {
    if (BLOCKED_DASHBOARD_KEY.test(key)) continue;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      next[key] = { views: value.views };
    } else {
      next[key] = value;
    }
  }
  return next;
}

function stripBlockedDashboardKeys(value) {
  if (Array.isArray(value)) return value.map((item) => stripBlockedDashboardKeys(item));
  if (!value || typeof value !== "object") return value;
  const clean = {};
  for (const [key, child] of Object.entries(value)) {
    if (BLOCKED_DASHBOARD_KEY.test(key)) continue;
    clean[key] = stripBlockedDashboardKeys(child);
  }
  return clean;
}

export async function handleDashboardRequest(request, env, now = new Date()) {
  const key = typeof env.UMAMI_API_KEY === "string" ? env.UMAMI_API_KEY.trim() : "";
  if (!key) {
    return privateJson(
      { error: "UMAMI_API_KEY is not configured yet", code: "MISSING_UMAMI_KEY" },
      503,
    );
  }

  const url = new URL(request.url);
  const parsed = parseMonthParam(url.searchParams.get("month"), now);
  if (parsed.error) {
    return privateJson({ error: parsed.error, code: "BAD_MONTH" }, 400);
  }

  const range = monthRange(parsed.month, now);
  const endAt = queryEndAt(range, now);
  try {
    const loaded = await Promise.all(SITES.map((site) => loadSite(site, key, range, endAt)));
    const reports = loaded.map((item) => item.report);
    const warnings = loaded.flatMap((item) => item.warnings);
    if (reports.every((site) => !site.available)) {
      return privateJson(
        { error: "Umami didn't return stats for either blog.", code: "UPSTREAM_FAILED" },
        502,
      );
    }
    return privateJson(assembleDashboard({
      reports,
      range,
      queryEnd: endAt,
      generatedAt: now,
      warnings,
    }));
  } catch (error) {
    if (error?.code === "UMAMI_UNAUTHORIZED") {
      return privateJson(
        {
          error: "Umami rejected the API key. Check the UMAMI_API_KEY secret.",
          code: "UMAMI_UNAUTHORIZED",
        },
        502,
      );
    }
    throw error;
  }
}

function rankPosts({ site, metrics, wpPosts, wpCategories, pageviews }) {
  const totals = new Map();
  for (const row of Array.isArray(metrics) ? metrics : []) {
    if (!isLikelyPostPath(row?.x)) continue;
    const path = normalizePostPath(row.x);
    const slug = slugFromPath(path);
    if (!slug) continue;
    const views = count(row?.y);
    const prev = totals.get(slug) || { slug, pageviews: 0 };
    prev.pageviews += views;
    totals.set(slug, prev);
  }

  const ranked = [...totals.values()]
    .sort((a, b) => b.pageviews - a.pageviews || a.slug.localeCompare(b.slug))
    .slice(0, TOP_POSTS);
  const postBySlug = new Map();
  for (const post of Array.isArray(wpPosts) ? wpPosts : []) {
    const slug = String(post?.slug || "").toLowerCase();
    if (slug) postBySlug.set(slug, post);
  }
  const categoryById = new Map();
  for (const category of Array.isArray(wpCategories) ? wpCategories : []) {
    categoryById.set(Number(category?.id), category);
  }

  return ranked.map((item, index) => {
    const wp = postBySlug.get(item.slug);
    const matched = Boolean(wp);
    const categories = matched
      ? (Array.isArray(wp.categories) ? wp.categories : [])
        .map((id) => categoryById.get(Number(id)))
        .filter(Boolean)
        .map((category) => ({
          id: Number(category.id),
          name: plainText(category.name) || "Untitled category",
          slug: String(category.slug || ""),
        }))
      : [];
    const title = matched ? plainText(wp.title) : titleFromSlug(item.slug);
    return {
      rank: index + 1,
      site: site.key,
      slug: item.slug,
      path: `/${item.slug}/`,
      title: title || titleFromSlug(item.slug),
      url: matched ? safePostUrl(wp.link, site.origin, item.slug) : `${site.origin}/${item.slug}/`,
      pageviews: item.pageviews,
      share: percent(item.pageviews, pageviews),
      categories,
      matched,
    };
  });
}

function aggregateCategories(posts, sitePageviews) {
  const map = new Map();
  for (const post of posts) {
    for (const category of post.categories) {
      const key = category.slug || String(category.id);
      let row = map.get(key);
      if (!row) {
        row = {
          id: category.id,
          name: category.name,
          slug: category.slug,
          pageviews: 0,
          postCount: 0,
          topPost: null,
        };
        map.set(key, row);
      }
      row.pageviews += post.pageviews;
      row.postCount += 1;
      if (!row.topPost || post.pageviews > row.topPost.pageviews) {
        row.topPost = {
          title: post.title,
          url: post.url,
          pageviews: post.pageviews,
          slug: post.slug,
        };
      }
    }
  }
  return [...map.values()]
    .filter((row) => !isUncategorizedCategory(row))
    .sort((a, b) => b.pageviews - a.pageviews || a.name.localeCompare(b.name))
    .slice(0, TOP_CATEGORIES)
    .map((row) => ({ ...row, share: percent(row.pageviews, sitePageviews) }));
}

async function loadSite(site, apiKey, range, endAt) {
  const warnings = [];
  let statsRes;
  let viewsRes;
  let metricsRes;
  let categoriesRes;
  try {
    [statsRes, viewsRes, metricsRes, categoriesRes] = await Promise.all([
      umamiGet(site.websiteId, "stats", apiKey, { startAt: range.startAt, endAt }),
      umamiGet(site.websiteId, "pageviews", apiKey, {
        startAt: range.startAt,
        endAt,
        unit: "day",
        timezone: TIMEZONE,
      }),
      umamiGet(site.websiteId, "metrics", apiKey, {
        startAt: range.startAt,
        endAt,
        type: "path",
        limit: 100,
      }),
      fetchCategories(site.origin),
    ]);
  } catch (error) {
    if (error?.code === "UMAMI_UNAUTHORIZED") throw error;
    return { report: unavailableSite(site, range), warnings: [warning(site, "umami", `${site.name} could not be reached.`)] };
  }

  ensureKeyAccepted(statsRes, viewsRes, metricsRes);
  if (!statsRes.ok && !viewsRes.ok && !metricsRes.ok) {
    return {
      report: unavailableSite(site, range),
      warnings: [warning(site, "umami", `${site.name} stats are unavailable right now.`)],
    };
  }

  const stats = statsRes.ok ? statsRes.data : {};
  const series = viewsRes.ok ? viewsRes.data : { pageviews: [], sessions: [] };
  const metrics = metricsRes.ok && Array.isArray(metricsRes.data) ? metricsRes.data : [];
  if (!statsRes.ok) warnings.push(warning(site, "umami", `${site.name} totals are unavailable for this month.`));
  if (!viewsRes.ok) warnings.push(warning(site, "umami", `${site.name} daily chart is unavailable for this month.`));
  if (!metricsRes.ok) warnings.push(warning(site, "umami", `${site.name} post paths are unavailable for this month.`));

  const slugs = topSlugs(metrics);
  let wpPosts = [];
  if (slugs.length) {
    const postsRes = await fetchPosts(site.origin, slugs);
    if (postsRes.ok) wpPosts = postsRes.posts;
    else warnings.push(warning(site, "wordpress", `${site.name} post titles could not be loaded, so unmatched slugs are used.`));
  }
  if (!categoriesRes.ok) {
    warnings.push(warning(site, "wordpress", `${site.name} categories could not be loaded.`));
  }

  return {
    report: buildSiteReport({
      site,
      stats,
      series,
      metrics,
      wpPosts,
      wpCategories: categoriesRes.categories,
      range,
    }),
    warnings,
  };
}

function unavailableSite(site, range) {
  const report = buildSiteReport({
    site,
    stats: {},
    series: {},
    metrics: [],
    wpPosts: [],
    wpCategories: [],
    range,
  });
  report.available = false;
  return report;
}

function topSlugs(metrics) {
  const slugs = [];
  const seen = new Set();
  const ranked = (Array.isArray(metrics) ? metrics : [])
    .filter((row) => isLikelyPostPath(row?.x))
    .map((row) => ({ slug: slugFromPath(normalizePostPath(row.x)), views: count(row?.y) }))
    .sort((a, b) => b.views - a.views || a.slug.localeCompare(b.slug));
  for (const row of ranked) {
    if (!row.slug || seen.has(row.slug)) continue;
    seen.add(row.slug);
    slugs.push(row.slug);
    if (slugs.length >= TOP_POSTS) break;
  }
  return slugs;
}

function ensureKeyAccepted(...results) {
  if (results.some((result) => result && (result.status === 401 || result.status === 403))) {
    const error = new Error("Umami rejected the API key");
    error.code = "UMAMI_UNAUTHORIZED";
    throw error;
  }
}

function warning(site, source, message) {
  return { site: site.key, source, message };
}

async function umamiGet(websiteId, resource, apiKey, params) {
  const url = new URL(`/v1/websites/${websiteId}/${resource}`, UMAMI_ORIGIN);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return cachedJson(url, {
    ttlSeconds: UMAMI_TTL_SECONDS,
    headers: {
      Accept: "application/json",
      "x-umami-api-key": apiKey,
    },
  });
}

async function fetchCategories(origin) {
  const categories = [];
  for (let page = 1; page <= 5; page += 1) {
    const url = new URL("/wp-json/wp/v2/categories", origin);
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(page));
    url.searchParams.set("_fields", "id,name,slug,count");
    const result = await cachedJson(url, { ttlSeconds: WP_TTL_SECONDS, headers: wpHeaders() });
    const batch = result.ok && Array.isArray(result.data) ? result.data : null;
    if (!batch) return page === 1 ? { ok: false, categories: [] } : { ok: true, categories };
    categories.push(...batch);
    if (batch.length < 100) break;
  }
  return { ok: true, categories };
}

async function fetchPosts(origin, slugs) {
  const unique = [...new Set(slugs.map((slug) => slug.toLowerCase()))].slice(0, TOP_POSTS);
  const groups = chunk(unique, POST_BATCH_SIZE);
  try {
    const batches = await Promise.all(groups.map(async (group) => {
      const url = new URL("/wp-json/wp/v2/posts", origin);
      for (const slug of group) url.searchParams.append("slug[]", slug);
      url.searchParams.set("per_page", "100");
      url.searchParams.set("_fields", "id,slug,link,title,categories");
      const result = await cachedJson(url, { ttlSeconds: WP_TTL_SECONDS, headers: wpHeaders() });
      if (!result.ok || !Array.isArray(result.data)) return { ok: false, posts: [] };
      return { ok: true, posts: result.data };
    }));
    if (batches.some((batch) => !batch.ok)) {
      return { ok: false, posts: batches.flatMap((batch) => batch.posts) };
    }
    return { ok: true, posts: batches.flatMap((batch) => batch.posts) };
  } catch {
    return { ok: false, posts: [] };
  }
}

function wpHeaders() {
  return {
    Accept: "application/json",
    "User-Agent": "alexhawker-monthly-dashboard/1.0 (+https://alexhawker.me)",
  };
}

async function cachedJson(url, { ttlSeconds, headers }) {
  const target = url.toString();
  const cache = globalThis.caches?.default;
  const cacheKey = new Request(target, { method: "GET" });
  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        return { ok: true, status: 200, data: await hit.json(), cached: true };
      }
    } catch {
      // A cache miss or a bad cached body falls through to the network.
    }
  }

  let response;
  try {
    response = await fetch(target, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    return { ok: false, status: 0, data: null, cached: false };
  }

  if (!response.ok) {
    return { ok: false, status: response.status, data: null, cached: false };
  }

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, status: 502, data: null, cached: false };
  }

  if (cache && ttlSeconds) {
    try {
      await cache.put(cacheKey, new Response(text, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${ttlSeconds}`,
        },
      }));
    } catch {
      // The dashboard still returns fresh data when the cache is unavailable.
    }
  }

  return { ok: true, status: 200, data, cached: false };
}

function indexPoints(points) {
  const map = new Map();
  if (!Array.isArray(points)) return map;
  for (const point of points) {
    const key = dateKeyFromPoint(point?.x);
    if (!key) continue;
    map.set(key, (map.get(key) || 0) + count(point?.y));
  }
  return map;
}

function safePostUrl(link, origin, slug) {
  if (typeof link === "string") {
    try {
      const url = new URL(link);
      if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
    } catch {
      // Fall back to the public permalink built from the slug.
    }
  }
  return `${origin}/${slug}/`;
}

function percent(part, whole) {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function count(value) {
  return Math.max(0, Math.round(num(value)));
}

function isoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function chunk(list, size) {
  const groups = [];
  for (let i = 0; i < list.length; i += size) groups.push(list.slice(i, i + size));
  return groups;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}
