#!/usr/bin/env node
/**
 * Turn a Meta Business Suite post export into the static Facebook snapshot
 * the monthly dashboard reads.
 *
 *   node scripts/import-facebook-csv.mjs <export.csv> --month 2026-12 \
 *     --out rojesh/monthly-dashboard/data/facebook-2026-12.json \
 *     --updated-at 2026-12-18T10:53:00-06:00
 *
 * The source CSV is never copied into the repo. Revenue columns —
 * Approximate earnings (USD), Content monetization (USD), Stars (USD),
 * and any other earnings, monetization, stars, or USD header — are
 * dropped before a row is turned into JSON. Omit --updated-at to stamp
 * the file with the current Central Time.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const TIMEZONE = "America/Chicago";
const TOP_POSTS = 30;

const BLOCKED_HEADER = /earn|monetiz|revenue|stars|\busd\b/i;

const TOPIC_RULES = [
  {
    slug: "sports",
    name: "Sports & UT Vols",
    weight: 3,
    re: /\b(vols|volunteers|neyland|rocky top|college football|playoff|hawkeyes|iowa|titans|eddie george|pat summitt|smokey|heupel|quarterback|outland trophy|bluecross bowl|pearl-cohn|signing day|gretchen walsh|pelicans|nba|pride of the southland|circle drill|marching band|nissan stadium|gameday|game day|faizon brandon|dylan lewis|xavier gilliam|athletics)\b/i,
  },
  {
    slug: "wildlife",
    name: "Wildlife & Nature",
    weight: 3,
    re: /\b(otters?|black bears?|bald eagles?|sandhill cranes?|bison|zoo|tortoise|rainbow trout|bats?\b|cardinal|hawk|crayfish|giraffe|catfish|topminnow|wildlife|lion cubs?|fish story|pearl farm|elk)\b/i,
  },
  {
    slug: "weather",
    name: "Weather & Outdoors",
    weight: 3,
    re: /\b(snow|snowfall|storms?|weather|drought|cold moon|full moon|el ni[nñ]o|flood(?:ing)?|warming shelters?|high winds?|fog|sunset|fall creek|mount le\s?conte|leconte|newfound gap|campgrounds?|wildfire|icy roads|heat record|blue haze|smokies|smoky mountains?|cades cove)\b/i,
  },
  {
    slug: "music",
    name: "Music & Culture",
    weight: 2,
    re: /\b(dolly parton|\bdolly\b(?!wood)|alan jackson|morgan wallen|elvis|graceland|opry|opryland|ella langley|bon jovi|ryman|jolene|carrie underwood|jamey johnson|concert|country music|leanne morgan|u2|miley cyrus|willie nelson|stella parton|freida parton|live music|bands?(?!\s+of))\b/i,
  },
  {
    slug: "food-travel",
    name: "Food & Travel",
    re: /\b(in-n-out|restaurants?|gatlinburg|pigeon forge|dollywood|hotels?|water\s?park|tourism|tourists?|harry potter|beale street|buc-ee|trolleys?|cruises?|discovery park|christmas town|ice skating|ice rink|anakeesta|air show|blue angels|coca-cola|movie theaters?)\b/i,
  },
  {
    slug: "holidays",
    name: "Holidays & Celebrations",
    re: /\b(christmas|new year'?s|ball drop|drone show|parade|holiday lights|santa|grinch|hanukkah)\b/i,
  },
  {
    slug: "state-news",
    name: "State News & Laws",
    re: /\b(laws?|bills?|senate|tax(?:es)?|troopers?|highway patrol|hospitals?|schools?|property tax|police|arson|inmates?|foster|mental health|jobs|nissan|layoff|licen[sc]es?|flu|covid|lifeflight|doctors?|patients?|quality of life|ranked|wallethub|wallet hub|drivers|scams?|investigation|corecivic|tdot|nuclear|water outage|gun laws|firearms|lawsuits?|home prices|real estate|disability|tva|utility|megawatt|usgs|zoning|personal data)\b/i,
  },
  {
    slug: "towns-history",
    name: "Small Towns & History",
    re: /\b(years ago|in 19\d\d|in 18\d\d|historic|tennessee'?s flag|watauga|reelfoot|new madrid|walking horse|biggest city|grocery store|best place to retire|community fridge|masonic temple|main street|bypass|state line|kentucky line)\b/i,
  },
];

const FALLBACK_TOPIC = { slug: "community", name: "Community" };

export function parseCsv(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const char = src[i];
    if (quoted) {
      if (char === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((record) => record.some((cell) => String(cell).trim() !== ""));
}

const ABBREVIATION = /(?:U\.S\.A|U\.S|Mr|Mrs|Ms|Dr|St|No|Jr|Sr|vs|Dec|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|a\.m|p\.m|Mt|Gen|Gov|Sen|Rep)\.$/i;

export function headlineFromTitle(title) {
  const line = String(title || "")
    .split(/\r?\n/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
  if (!line) return "Untitled post";
  const sentences = splitSentences(line);
  let headline = sentences[0] || line;
  if (sentences[1] && headline.length < 60) headline = `${headline} ${sentences[1]}`;
  if (headline.length <= 160) return headline;
  const cut = headline.slice(0, 157);
  const space = cut.lastIndexOf(" ");
  return `${(space > 80 ? cut.slice(0, space) : cut).replace(/[,\s;:–-]+$/u, "")}…`;
}

function splitSentences(line) {
  const sentences = [];
  let start = 0;
  for (let index = 0; index < line.length; index += 1) {
    if (!sentenceBoundary(line, index)) continue;
    const sentence = line.slice(start, index + 1).trim();
    if (sentence) sentences.push(sentence);
    start = index + 1;
  }
  const rest = line.slice(start).trim();
  if (rest) sentences.push(rest);
  return sentences;
}

function sentenceBoundary(line, index) {
  const char = line[index];
  if (char !== "." && char !== "!" && char !== "?") return false;
  if (char === "." && /\d/.test(line[index - 1] || "") && /\d/.test(line[index + 1] || "")) return false;
  const prefix = line.slice(0, index + 1);
  if (char === "." && ABBREVIATION.test(prefix)) return false;
  if (char === "." && /(?:^|\s)[A-Za-z]\.$/.test(prefix)) return false;
  const next = line[index + 1];
  return next == null || next === " " || next === "\"";
}

export function classifyTopic(title) {
  const text = String(title || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"');
  const leadBreak = text.indexOf("\n\n");
  const lead = (leadBreak === -1 ? text : text.slice(0, leadBreak)).slice(0, 320);
  const rest = text.slice(lead.length);
  let best = null;
  let bestScore = 0;
  for (const topic of TOPIC_RULES) {
    const pattern = new RegExp(topic.re.source, "gi");
    const leadHits = lead.match(pattern)?.length || 0;
    pattern.lastIndex = 0;
    const restHits = rest.match(pattern)?.length || 0;
    const score = (leadHits * 4 + restHits) * (topic.weight || 1);
    if (score > bestScore) {
      bestScore = score;
      best = topic;
    }
  }
  return best ? { slug: best.slug, name: best.name } : { ...FALLBACK_TOPIC };
}

export function chicagoTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type).value;
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const second = Number(get("second"));
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetMinutes = Math.round((localAsUtc - date.getTime()) / 60000);
  return formatOffset(year, month, day, hour, minute, second, offsetMinutes);
}

export function buildSnapshot(csvText, { month, updatedAt, now = new Date() } = {}) {
  const table = parseCsv(csvText);
  if (table.length < 2) throw new Error("The CSV has no post rows.");
  const header = table[0].map((cell) => cell.trim());
  const blocked = header.filter((name) => BLOCKED_HEADER.test(name));
  if (!blocked.length) {
    throw new Error("This does not look like a Meta export: no revenue columns were found to strip.");
  }
  const index = new Map();
  header.forEach((name, position) => {
    if (!index.has(name)) index.set(name, position);
  });
  const required = ["Title", "Publish time", "Post type", "Permalink", "Views", "Viewers", "Interactions", "Reactions", "Comments", "Shares", "Saves", "Net follows"];
  const missing = required.filter((name) => !index.has(name));
  if (missing.length) throw new Error(`The CSV is missing ${missing.join(", ")}.`);

  const posts = [];
  let skipped = 0;
  for (const record of table.slice(1)) {
    const published = parsePublishTime(cell(record, index, "Publish time"));
    if (!published) {
      skipped += 1;
      continue;
    }
    if (month && published.month !== month) continue;
    const title = cell(record, index, "Title");
    const topic = classifyTopic(title);
    posts.push({
      publishTime: published.iso,
      date: published.date,
      postType: cell(record, index, "Post type").trim() || "Other",
      topic: topic.name,
      topicSlug: topic.slug,
      headline: headlineFromTitle(title),
      views: integer(cell(record, index, "Views")),
      viewers: integer(cell(record, index, "Viewers")),
      interactions: integer(cell(record, index, "Interactions")),
      reactions: integer(cell(record, index, "Reactions")),
      comments: integer(cell(record, index, "Comments")),
      shares: integer(cell(record, index, "Shares")),
      saves: integer(cell(record, index, "Saves")),
      netFollows: integer(cell(record, index, "Net follows")),
      permalink: safePermalink(cell(record, index, "Permalink")),
    });
  }
  if (!posts.length) throw new Error(month ? `No posts were published in ${month}.` : "No posts had a publish time.");

  const months = [...new Set(posts.map((post) => post.date.slice(0, 7)))].sort();
  if (!month && months.length > 1) {
    throw new Error(`The export covers ${months.join(", ")}. Pass --month YYYY-MM to choose one.`);
  }
  const snapshotMonth = month || months[0];
  const inMonth = posts.filter((post) => post.date.startsWith(snapshotMonth));
  if (!inMonth.length) throw new Error(`No posts were published in ${snapshotMonth}.`);

  const dates = inMonth.map((post) => post.date).sort();
  const start = dates[0];
  const end = dates[dates.length - 1];
  const summary = {
    views: sum(inMonth, "views"),
    viewers: sum(inMonth, "viewers"),
    interactions: sum(inMonth, "interactions"),
    reactions: sum(inMonth, "reactions"),
    comments: sum(inMonth, "comments"),
    shares: sum(inMonth, "shares"),
    saves: sum(inMonth, "saves"),
    netFollows: sum(inMonth, "netFollows"),
    postCount: inMonth.length,
  };
  const daysCovered = inclusiveDays(start, end);
  const daysInMonth = new Date(Date.UTC(Number(snapshotMonth.slice(0, 4)), Number(snapshotMonth.slice(5, 7)), 0)).getUTCDate();
  summary.daysCovered = daysCovered;
  summary.daysInMonth = daysInMonth;
  summary.dailyAverage = Math.round(summary.views / daysCovered);
  summary.projectedViews = daysCovered >= daysInMonth
    ? summary.views
    : Math.round(summary.views * (daysInMonth / daysCovered));

  const snapshot = {
    month: snapshotMonth,
    updatedAt: updatedAt || chicagoTimestamp(now),
    source: "Meta Business Suite manual export",
    dateRange: {
      start,
      end,
      label: rangeLabel(start, end),
    },
    summary,
    dailyViews: dailyViews(inMonth, start, end),
    postTypes: breakdown(inMonth, (post) => post.postType, (name) => slugify(name), summary.views),
    topics: breakdown(inMonth, (post) => post.topic, (name) => topicSlug(name), summary.views),
    topPosts: topPosts(inMonth),
  };
  if (skipped) snapshot.skippedRows = skipped;
  assertNoRevenue(snapshot);
  return snapshot;
}

function cell(record, index, name) {
  return record[index.get(name)] ?? "";
}

function integer(value) {
  const cleaned = String(value ?? "").replace(/[$,\s]/g, "");
  if (!cleaned || cleaned === "--" || cleaned === "—") return 0;
  const number = Number(cleaned);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number);
}

function sum(posts, key) {
  return posts.reduce((total, post) => total + post[key], 0);
}

function safePermalink(value) {
  try {
    const url = new URL(String(value).trim());
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
  } catch {
    return "";
  }
  return "";
}

function parsePublishTime(value) {
  const match = String(value).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const offset = chicagoOffsetMinutes(year, month, day, hour, minute);
  return {
    date,
    month: date.slice(0, 7),
    iso: formatOffset(year, month, day, hour, minute, 0, offset),
  };
}

function chicagoOffsetMinutes(year, month, day, hour, minute) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  let utc = Date.UTC(year, month - 1, day, hour, minute, 0);
  for (let pass = 0; pass < 4; pass += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(utc)).map((part) => [part.type, part.value]));
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    const target = Date.UTC(year, month - 1, day, hour, minute);
    const delta = target - shown;
    if (delta === 0) break;
    utc += delta;
  }
  return Math.round((Date.UTC(year, month - 1, day, hour, minute) - utc) / 60000);
}

function formatOffset(year, month, day, hour, minute, second, offsetMinutes) {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, "0");
  const minutes = String(absolute % 60).padStart(2, "0");
  const pad = (value) => String(value).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${sign}${hours}:${minutes}`;
}

function inclusiveDays(start, end) {
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000) + 1;
}

function rangeLabel(start, end) {
  const format = (iso, withYear) => new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  if (start === end) return format(start, true);
  if (sameYear) return `${format(start, false)} – ${format(end, false)}, ${end.slice(0, 4)}`;
  return `${format(start, true)} – ${format(end, true)}`;
}

function dailyViews(posts, start, end) {
  const byDate = new Map();
  for (const post of posts) {
    const bucket = byDate.get(post.date) || { views: 0, postCount: 0 };
    bucket.views += post.views;
    bucket.postCount += 1;
    byDate.set(post.date, bucket);
  }
  const days = [];
  for (let cursor = start; cursor <= end; cursor = nextDate(cursor)) {
    const bucket = byDate.get(cursor) || { views: 0, postCount: 0 };
    days.push({ date: cursor, views: bucket.views, postCount: bucket.postCount });
  }
  return days;
}

function nextDate(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function breakdown(posts, labelOf, slugOf, totalViews) {
  const groups = new Map();
  for (const post of posts) {
    const name = labelOf(post);
    const group = groups.get(name) || { name, views: 0, postCount: 0, topViews: -1, topPostTitle: "" };
    group.views += post.views;
    group.postCount += 1;
    if (post.views > group.topViews) {
      group.topViews = post.views;
      group.topPostTitle = post.headline;
    }
    groups.set(name, group);
  }
  return [...groups.values()]
    .map((group) => ({
      name: group.name,
      slug: slugOf(group.name),
      views: group.views,
      postCount: group.postCount,
      avgViews: Math.round(group.views / group.postCount),
      sharePct: totalViews ? Math.round((group.views / totalViews) * 1000) / 10 : 0,
      topPostTitle: group.topPostTitle,
    }))
    .sort((a, b) => b.views - a.views || a.name.localeCompare(b.name));
}

function topicSlug(name) {
  return TOPIC_RULES.find((topic) => topic.name === name)?.slug || slugify(name);
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "other";
}

function topPosts(posts) {
  return [...posts]
    .sort((a, b) => b.views - a.views || a.headline.localeCompare(b.headline))
    .slice(0, TOP_POSTS)
    .map((post, index) => ({
      rank: index + 1,
      headline: post.headline,
      publishTime: post.publishTime,
      postType: post.postType,
      topic: post.topic,
      topicSlug: post.topicSlug,
      views: post.views,
      viewers: post.viewers,
      interactions: post.interactions,
      reactions: post.reactions,
      comments: post.comments,
      shares: post.shares,
      saves: post.saves,
      netFollows: post.netFollows,
      permalink: post.permalink,
    }));
}

function assertNoRevenue(snapshot) {
  const keys = [];
  walk(snapshot, keys);
  const leaked = keys.filter((key) => BLOCKED_HEADER.test(key));
  if (leaked.length) throw new Error(`Refusing to write revenue fields: ${leaked.join(", ")}`);
}

function walk(value, keys) {
  if (Array.isArray(value)) {
    value.forEach((item) => walk(item, keys));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    keys.push(key);
    walk(child, keys);
  }
}

function printHelp() {
  console.log(`Usage: node scripts/import-facebook-csv.mjs <export.csv> [--month YYYY-MM] [--out file.json] [--updated-at ISO] [--review]

Reads a Meta Business Suite CSV and writes a performance snapshot.
Earnings, monetization, stars, and other USD columns are not copied.`);
}

function parseArgs(argv) {
  const args = { review: false, rest: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") args.help = true;
    else if (token === "--review") args.review = true;
    else if (token === "--month") args.month = argv[++i];
    else if (token === "--out") args.out = argv[++i];
    else if (token === "--updated-at") args.updatedAt = argv[++i];
    else if (token.startsWith("--")) throw new Error(`Unknown option ${token}`);
    else args.rest.push(token);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.rest.length !== 1) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }
  if (args.month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(args.month)) {
    throw new Error("--month must be YYYY-MM");
  }
  const csvPath = resolve(args.rest[0]);
  const snapshot = buildSnapshot(readFileSync(csvPath, "utf8"), {
    month: args.month,
    updatedAt: args.updatedAt,
  });
  if (args.review) {
    console.log(`${snapshot.month}  ${snapshot.dateRange.label}  ${snapshot.summary.postCount} posts  ${snapshot.summary.views} views`);
    console.log("Post types:");
    for (const type of snapshot.postTypes) console.log(`  ${type.name}\t${type.postCount}\t${type.views}\t${type.avgViews}\t${type.sharePct}%`);
    console.log("Topics:");
    for (const topic of snapshot.topics) console.log(`  ${topic.name}\t${topic.postCount}\t${topic.views}\t${topic.sharePct}%\t${topic.topPostTitle}`);
    return;
  }
  const out = resolve(args.out || `rojesh/monthly-dashboard/data/facebook-${snapshot.month}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`Wrote ${out}`);
  console.log(`${snapshot.dateRange.label} · ${snapshot.summary.postCount} posts · ${snapshot.summary.views} views · updated ${snapshot.updatedAt}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message || error);
    process.exit(1);
  }
}
