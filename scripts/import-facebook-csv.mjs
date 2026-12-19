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
 * the file with the current Central Time. Omit --month to use the
 * dominant publish month in the export.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSnapshot, chicagoTimestamp, classifyTopic, headlineFromTitle, parseCsv } from "../src/facebook-csv.js";

export { buildSnapshot, chicagoTimestamp, classifyTopic, headlineFromTitle, parseCsv };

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
