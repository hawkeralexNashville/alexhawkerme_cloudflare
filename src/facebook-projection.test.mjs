import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./test-polyfill.mjs";
import worker from "./worker.js";
import { buildSnapshot } from "./facebook-csv.js";
import {
  BLEND_FULL_DAYS,
  CURVE_MIN_POSTS,
  FACEBOOK_BASELINE_VIEWS,
  HISTORY_KEEP,
  MATURE_HOURS,
  applyFacebookProjection,
  blendWeight,
  curveIsReady,
  estimateGrowthCurve,
  facebookHistoryKey,
  pruneHistoryIndex,
  projectFacebookMonth,
} from "../js/facebook-projection.js";
import { assemblePay, projectFacebookViews } from "../js/rojesh-pay.js";

const HEADER = "Post ID,Title,Publish time,Permalink,Post type,Views,Viewers,Interactions,Reactions,Comments,Shares,Saves,Net follows,Approximate earnings (USD)";

function csvRow(id, published, views) {
  return `${id},"Snow on the Smokies.",${published},https://www.facebook.com/realtennessee/posts/${id},Photo,${views},10,1,1,0,0,0,0,0.01`;
}

function post(date, views, hour = 9) {
  return {
    id: `${date}-${hour}-${views}`,
    permalink: `https://www.facebook.com/realtennessee/posts/${date}-${hour}`,
    publishTime: `${date}T${String(hour).padStart(2, "0")}:00:00-06:00`,
    date,
    views,
  };
}

describe("facebook projection constants", () => {
  it("reuses the 13M baseline and documents the maturity window", () => {
    assert.equal(FACEBOOK_BASELINE_VIEWS, 13_000_000);
    assert.equal(MATURE_HOURS, 48);
    assert.equal(BLEND_FULL_DAYS, 14);
    assert.equal(HISTORY_KEEP, 20);
  });
});

describe("matured-day exclusion and blend", () => {
  const now = new Date("2027-01-10T18:00:00.000Z");

  it("excludes days whose posts are younger than 48 hours", () => {
    const projection = projectFacebookMonth({
      month: "2027-01",
      posts: [
        post("2027-01-01", 400_000),
        post("2027-01-02", 400_000),
        post("2027-01-08", 50_000),
        post("2027-01-09", 40_000),
      ],
      views: 890_000,
      daysCovered: 9,
      daysInMonth: 31,
      updatedAt: "2027-01-10T12:00:00-06:00",
      now,
    });
    assert.equal(projection.method, "early-month-blend");
    assert.equal(projection.maturedDays, 2);
    const pace = (800_000 / 2) * 31 + 90_000;
    const weight = 2 / 14;
    const expected = Math.round(weight * pace + (1 - weight) * FACEBOOK_BASELINE_VIEWS);
    assert.equal(projection.projectedViews, Math.max(890_000, expected));
  });

  it("sets blend weight at day 1, day 7, day 14, and a closed month", () => {
    assert.equal(blendWeight(1), 1 / 14);
    assert.equal(blendWeight(7), 0.5);
    assert.equal(blendWeight(14), 1);
    assert.equal(blendWeight(21), 1);

    const day1 = projectFacebookMonth({
      month: "2027-01",
      posts: [post("2027-01-01", 200_000)],
      views: 200_000,
      daysCovered: 1,
      daysInMonth: 31,
      updatedAt: "2027-01-04T12:00:00-06:00",
      now: new Date("2027-01-04T18:00:00.000Z"),
    });
    assert.equal(day1.maturedDays, 1);
    assert.equal(day1.blendWeight, 0.071);

    const closed = projectFacebookMonth({
      month: "2026-12",
      posts: [post("2026-12-01", 7_000_000)],
      views: 7_000_000,
      daysCovered: 18,
      daysInMonth: 31,
      updatedAt: "2026-12-18T10:53:00-06:00",
      now: new Date("2027-01-02T18:00:00.000Z"),
    });
    assert.equal(closed.method, "closed");
    assert.equal(closed.projectedViews, 7_000_000);
    assert.equal(closed.blendWeight, 1);
  });

  it("falls back to the baseline when no days are mature yet", () => {
    const projection = projectFacebookMonth({
      month: "2027-01",
      posts: [post("2027-01-01", 180_000), post("2027-01-02", 90_000, 8)],
      views: 270_000,
      daysCovered: 2,
      daysInMonth: 31,
      updatedAt: "2027-01-02T12:00:00-06:00",
      now: new Date("2027-01-02T18:00:00.000Z"),
    });
    assert.equal(projection.maturedDays, 0);
    assert.equal(projection.blendWeight, 0);
    assert.equal(projection.projectedViews, FACEBOOK_BASELINE_VIEWS);
    assert.match(projection.note, /13M/);
  });

  it("uses actual views for a closed month and for a fully covered mature export", () => {
    const closed = projectFacebookMonth({
      month: "2026-12",
      posts: [post("2026-12-31", 12_345_678, 10)],
      views: 12_345_678,
      daysCovered: 31,
      daysInMonth: 31,
      updatedAt: "2027-01-03T12:00:00-06:00",
      now: new Date("2027-01-03T18:00:00.000Z"),
    });
    assert.equal(closed.projectedViews, 12_345_678);
    assert.equal(closed.method, "closed");

    const covered = projectFacebookMonth({
      month: "2027-01",
      posts: [post("2027-01-31", 11_000_000, 10)],
      views: 11_000_000,
      daysCovered: 31,
      daysInMonth: 31,
      updatedAt: "2027-02-03T12:00:00-06:00",
      now: new Date("2027-01-31T18:00:00.000Z"),
    });
    assert.equal(covered.method, "closed");
    assert.equal(covered.projectedViews, 11_000_000);
  });

  it("guards divide-by-zero and NaN inputs", () => {
    const empty = projectFacebookMonth({
      month: "2027-01",
      posts: [],
      views: Number.NaN,
      daysCovered: 0,
      daysInMonth: 0,
      updatedAt: "not-a-date",
      now: new Date("2027-01-02T18:00:00.000Z"),
    });
    assert.equal(Number.isFinite(empty.projectedViews), true);
    assert.equal(empty.projectedViews, FACEBOOK_BASELINE_VIEWS);

    const zeros = projectFacebookMonth({
      month: "2027-01",
      posts: [post("2027-01-01", 0)],
      views: 0,
      daysCovered: 0,
      daysInMonth: 31,
      updatedAt: "2027-01-10T12:00:00-06:00",
      now: new Date("2027-01-10T18:00:00.000Z"),
    });
    assert.equal(Number.isFinite(zeros.projectedViews), true);
    assert.ok(zeros.projectedViews >= 0);
  });
});

describe("history pruning", () => {
  it("keeps the newest 20 uploads and lists the older keys to delete", () => {
    const entries = Array.from({ length: 23 }, (_, index) => ({
      key: facebookHistoryKey("2027-01", `2027-01-${String(index + 1).padStart(2, "0")}T12:00:00.000Z`),
      uploadedAt: `2027-01-${String(index + 1).padStart(2, "0")}T12:00:00.000Z`,
    }));
    const { kept, pruned } = pruneHistoryIndex(entries, HISTORY_KEEP);
    assert.equal(kept.length, 20);
    assert.equal(pruned.length, 3);
    assert.equal(kept[0].uploadedAt, "2027-01-23T12:00:00.000Z");
    assert.equal(pruned[0].uploadedAt, "2027-01-03T12:00:00.000Z");
  });
});

describe("learned growth curve", () => {
  function historyFixture({ posts = 50, uploads = 3, spanDays = 8 } = {}) {
    const start = Date.parse("2027-01-01T12:00:00.000Z");
    const entries = [];
    for (let upload = 0; upload < uploads; upload += 1) {
      const uploadedAt = new Date(start + (upload * spanDays * 86_400_000) / Math.max(uploads - 1, 1)).toISOString();
      const rows = [];
      for (let i = 0; i < posts; i += 1) {
        const published = new Date(start - 2 * 3_600_000 + i * 60_000);
        const ageHours = (Date.parse(uploadedAt) - published.getTime()) / 3_600_000;
        const matureViews = 10_000 + i;
        const fraction = ageHours < 12 ? 0.25 : ageHours < 24 ? 0.4 : ageHours < 48 ? 0.55 : ageHours < 72 ? 0.7 : ageHours < 120 ? 0.82 : ageHours < 168 ? 0.92 : 1;
        rows.push({
          id: `post-${i}`,
          permalink: `https://www.facebook.com/realtennessee/posts/${i}`,
          publishTime: published.toISOString(),
          views: Math.round(matureViews * fraction),
        });
      }
      entries.push({ uploadedAt, posts: rows });
    }
    return entries;
  }

  it("estimates median bucket fractions from synthetic pairs", () => {
    const curve = estimateGrowthCurve(historyFixture(), { now: new Date("2027-01-10T00:00:00.000Z") });
    assert.equal(curve.postCount >= CURVE_MIN_POSTS, true);
    assert.equal(curve.ready, true);
    assert.ok(curve.buckets["0-12h"].medianFraction > 0.2);
    assert.ok(curve.buckets["0-12h"].medianFraction < 0.3);
    assert.equal(curve.buckets["7d+"].medianFraction, 1);
  });

  it("stays on the early-month blend until the thresholds are met, then switches", () => {
    const thin = estimateGrowthCurve(historyFixture({ posts: 10, uploads: 2, spanDays: 2 }));
    assert.equal(curveIsReady(thin), false);

    const snapshot = {
      month: "2027-01",
      updatedAt: "2027-01-04T12:00:00-06:00",
      summary: { views: 200_000, daysCovered: 3, daysInMonth: 31 },
      posts: [post("2027-01-03", 50_000, 10), post("2027-01-04", 20_000, 8)],
    };
    const early = applyFacebookProjection(structuredClone(snapshot), {
      now: new Date("2027-01-04T18:00:00.000Z"),
      growthCurve: thin,
    });
    assert.equal(early.summary.projectionMethod, "early-month-blend");

    const ready = estimateGrowthCurve(historyFixture());
    const switched = applyFacebookProjection(structuredClone(snapshot), {
      now: new Date("2027-01-04T18:00:00.000Z"),
      growthCurve: ready,
    });
    assert.equal(switched.summary.projectionMethod, "learned-growth-curve");
    assert.equal(switched.summary.projectionLabel, "Learned growth curve");
    assert.ok(switched.summary.projectedViews > snapshot.summary.views);
  });

  it("does not divide by a zero curve fraction", () => {
    const curve = {
      ready: true,
      postCount: 50,
      uploadCount: 3,
      spanDays: 8,
      buckets: { "0-12h": { medianFraction: 0 }, "12-24h": { medianFraction: 0 } },
    };
    const projection = projectFacebookMonth({
      month: "2027-01",
      posts: [post("2027-01-04", 12_000, 8)],
      views: 12_000,
      daysCovered: 4,
      daysInMonth: 31,
      updatedAt: "2027-01-04T12:00:00-06:00",
      now: new Date("2027-01-04T18:00:00.000Z"),
      growthCurve: curve,
    });
    assert.equal(Number.isFinite(projection.projectedViews), true);
    assert.ok(projection.projectedViews >= 12_000);
  });
});

describe("pay page Facebook projection", () => {
  it("uses the matured-day blend for Facebook and the completed-day blend for blogs", () => {
    const snapshot = {
      month: "2027-01",
      updatedAt: "2027-01-02T12:00:00-06:00",
      summary: { views: 270_000, daysCovered: 2, daysInMonth: 31, projectedViews: 4_185_000 },
      posts: [post("2027-01-01", 180_000), post("2027-01-02", 90_000, 8)],
    };
    const now = new Date("2027-01-02T18:00:00.000Z");
    assert.equal(projectFacebookViews(snapshot, { now }), FACEBOOK_BASELINE_VIEWS);
    const pay = assemblePay({
      month: "2027-01",
      now,
      nashvilleViews: 10_000,
      realtnViews: 2_000,
      facebookViews: 270_000,
      facebookSnapshot: snapshot,
      nashvilleDaily: [
        { date: "2027-01-01", pageviews: 7_000 },
        { date: "2027-01-02", pageviews: 3_000 },
      ],
    });
    assert.equal(pay.properties.facebook.projectedViews, FACEBOOK_BASELINE_VIEWS);
    const pace = 7_000 * 31;
    const weight = 1 / 14;
    const expected = Math.max(10_000, Math.round(weight * pace + (1 - weight) * 135_000));
    assert.equal(pay.properties.nashville.projectedViews, expected);
  });
});

describe("facebook upload history API", () => {
  const firstCsv = [
    HEADER,
    csvRow(1, "01/01/2027 09:00", 1200),
    csvRow(2, "01/02/2027 08:00", 800),
  ].join("\n");
  const secondCsv = [
    HEADER,
    csvRow(1, "01/01/2027 09:00", 2400),
    csvRow(2, "01/02/2027 08:00", 1600),
    csvRow(3, "01/03/2027 10:00", 400),
  ].join("\n");

  it("keeps history, restores a prior upload, and rejects unauthenticated access", async () => {
    const kv = mockKv();
    const env = {
      ROJESH_PASSWORD: "secret-pass",
      CREATE_PASSWORD: "create-pass",
      DASHBOARD_KV: kv,
      ASSETS: { fetch: async () => new Response("missing", { status: 404 }) },
    };

    const blocked = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-history?month=2027-01"), env);
    assert.equal(blocked.status, 401);

    const cookie = await signIn(env);
    const createCookie = await signInCreate(env);
    const first = await upload(env, createCookie, firstCsv, "2027-01-02T18:00:00.000Z");
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.summary.views, 2000);

    const second = await upload(env, createCookie, secondCsv, "2027-01-04T18:00:00.000Z");
    assert.equal(second.status, 200);
    assert.equal((await second.json()).summary.views, 4400);

    const historyKeys = [...kv.store.keys()].filter((key) => key.startsWith("facebook_history:2027-01:"));
    assert.equal(historyKeys.length, 2);
    const history = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-history?month=2027-01", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(history.status, 200);
    const historyBody = await history.json();
    assert.equal(historyBody.uploads.length, 2);
    assert.equal(historyBody.uploads[0].views, 4400);
    assert.equal(historyBody.uploads[1].views, 2000);
    assert.ok(historyBody.uploads[1].dateRange);
    assert.equal(historyBody.uploads[1].postCount, 2);

    const restore = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-restore", {
      method: "POST",
      headers: {
        Cookie: createCookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ month: "2027-01", key: historyBody.uploads[1].key }),
    }), env);
    assert.equal(restore.status, 200);
    const restored = await restore.json();
    assert.equal(restored.summary.views, 2000);
    const active = JSON.parse(kv.store.get("facebook:2027-01"));
    assert.equal(active.summary.views, 2000);
    assert.equal(Number.isFinite(active.summary.projectedViews), true);

    const viaCreate = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/facebook-history?month=2027-01", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(viaCreate.status, 403);

    const createHistory = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-history?month=2027-01", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(createHistory.status, 200);

    const rojeshOnCreate = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-history?month=2027-01", {
      headers: { Cookie: cookie },
    }), env);
    assert.equal(rojeshOnCreate.status, 403);

    const pages = await worker.fetch(new Request("https://alexhawker.me/rojesh/monthly-dashboard/"), env);
    assert.equal(pages.status, 200);
    assert.match(await pages.text(), /Sign in/);
    const gated = await worker.fetch(new Request("https://alexhawker.me/create/rojesh-pay/"), env);
    assert.equal(gated.status, 200);
    assert.match(await gated.text(), /Sign in|password/i);
  });

  it("prunes history past 20 uploads", async () => {
    const kv = mockKv();
    const env = {
      ROJESH_PASSWORD: "secret-pass",
      CREATE_PASSWORD: "create-pass",
      DASHBOARD_KV: kv,
      ASSETS: { fetch: async () => new Response("missing", { status: 404 }) },
    };
    const cookie = await signInCreate(env);
    for (let i = 0; i < 21; i += 1) {
      const csv = [HEADER, csvRow(1, "01/01/2027 09:00", 1000 + i)].join("\n");
      const response = await upload(env, cookie, csv);
      assert.equal(response.status, 200);
    }
    const historyKeys = [...kv.store.keys()].filter((key) => key.startsWith("facebook_history:2027-01:"));
    assert.equal(historyKeys.length, 20);
    const index = JSON.parse(kv.store.get("facebook_history_index:2027-01"));
    assert.equal(index.length, 20);
  });
});

describe("csv snapshot projection", () => {
  it("writes matured-day projection fields onto a new snapshot", () => {
    const csv = [HEADER, csvRow(1, "01/01/2027 09:00", 180000), csvRow(2, "01/02/2027 08:00", 90000)].join("\n");
    const snapshot = buildSnapshot(csv, {
      month: "2027-01",
      now: new Date("2027-01-02T18:00:00.000Z"),
    });
    assert.equal(snapshot.posts.length, 2);
    assert.equal(snapshot.posts[0].id, "1");
    assert.equal(snapshot.summary.projectionMethod, "early-month-blend");
    assert.equal(snapshot.summary.projectedViews, FACEBOOK_BASELINE_VIEWS);
    assert.match(snapshot.summary.projectionNote, /at least 2 days old/);
  });
});

function mockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    async get(key, type) {
      if (!store.has(key)) return null;
      const value = store.get(key);
      return type === "json" ? JSON.parse(value) : value;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix } = {}) {
      const keys = [...store.keys()]
        .filter((name) => !prefix || name.startsWith(prefix))
        .sort()
        .map((name) => ({ name }));
      return { keys, list_complete: true };
    },
  };
}

async function signIn(env) {
  const response = await worker.fetch(new Request("https://alexhawker.me/rojesh/", {
    method: "POST",
    headers: {
      Origin: "https://alexhawker.me",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ password: "secret-pass", next: "/rojesh/monthly-dashboard/" }),
  }), env);
  assert.equal(response.status, 303);
  return (response.headers.get("Set-Cookie") || "").split(";")[0];
}

async function signInCreate(env) {
  const response = await worker.fetch(new Request("https://alexhawker.me/create/", {
    method: "POST",
    headers: {
      Origin: "https://alexhawker.me",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ password: "create-pass", next: "/create/rojesh-pay/" }),
  }), env);
  assert.equal(response.status, 303);
  return (response.headers.get("Set-Cookie") || "").split(";")[0];
}

async function upload(env, cookie, csv) {
  return worker.fetch(new Request("https://alexhawker.me/create/api/facebook-upload", {
    method: "POST",
    headers: {
      Cookie: cookie,
      Origin: "https://alexhawker.me",
      "Content-Type": "text/csv",
    },
    body: csv,
  }), env);
}
