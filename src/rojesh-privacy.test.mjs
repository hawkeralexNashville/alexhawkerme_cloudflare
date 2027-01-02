import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import "./test-polyfill.mjs";
import worker from "./worker.js";

const KEY_RE = /earn|revenue|monetiz|\brpm\b|\busd\b|income|payout|bonus/i;
const VALUE_WORD_RE = /\b(?:earn(?:ed|ings|s)?|revenue|monetiz\w*|rpm|usd|income|payout)\b/i;
const DOLLAR_RE = /\$\s*\d/;
const CONTENT_FIELDS = new Set(["headline", "title", "topPostTitle", "permalink", "name", "slug", "topic", "topicSlug"]);

const WRITE_PATHS = [
  "/rojesh/api/facebook-upload",
  "/rojesh/api/facebook-history",
  "/rojesh/api/facebook-restore",
  "/create/api/facebook-upload",
  "/create/api/facebook-history",
  "/create/api/facebook-restore",
];

describe("facebook upload isolation", () => {
  it("blocks Rojesh, allows create, and rejects a missing session on upload, history, and restore", async () => {
    const env = baseEnv();
    const rojeshCookie = await signInRojesh(env);
    const createCookie = await signInCreate(env);

    for (const path of WRITE_PATHS) {
      const method = path.endsWith("history") ? "GET" : "POST";
      const anonymous = await worker.fetch(new Request(`https://alexhawker.me${path}`, {
        method,
        headers: { Origin: "https://alexhawker.me" },
      }), env);
      assert.ok([401, 403, 404].includes(anonymous.status), `${path} anonymous ${anonymous.status}`);

      const rojesh = await worker.fetch(new Request(`https://alexhawker.me${path}`, {
        method,
        headers: { Cookie: rojeshCookie, Origin: "https://alexhawker.me" },
      }), env);
      assert.ok([403, 404].includes(rojesh.status), `${path} rojesh ${rojesh.status}`);
    }

    const csv = [
      "Post ID,Title,Publish time,Permalink,Post type,Views,Viewers,Interactions,Reactions,Comments,Shares,Saves,Net follows,Approximate earnings (USD)",
      "1,\"Snow on the Smokies.\",12/03/2026 08:00,https://www.facebook.com/realtennessee/posts/1,Photo,\"1,200\",800,10,8,1,1,0,1,12.50",
    ].join("\n");
    const uploaded = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-upload?month=2026-12", {
      method: "POST",
      headers: {
        Cookie: createCookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "text/csv",
      },
      body: csv,
    }), env);
    assert.equal(uploaded.status, 200);
    const snapshot = await uploaded.json();
    assert.equal(snapshot.summary.views, 1200);
    assert.equal(JSON.stringify(snapshot).includes("12.50"), false);

    const history = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-history?month=2026-12", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(history.status, 200);
    const historyBody = await history.json();
    assert.equal(historyBody.uploads.length, 1);

    const restored = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-restore", {
      method: "POST",
      headers: {
        Cookie: createCookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ month: "2026-12", key: historyBody.uploads[0].key }),
    }), env);
    assert.equal(restored.status, 200);
  });

  it("keeps the Rojesh dashboard free of upload UI and blocks the uploads page", async () => {
    const html = readFileSync(new URL("../rojesh/monthly-dashboard/index.html", import.meta.url), "utf8");
    const script = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.js", import.meta.url), "utf8");
    const css = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.css", import.meta.url), "utf8");
    for (const source of [html, script, css]) {
      assert.doesNotMatch(source, /Upload CSV|Upload history|Restore this version|facebook-upload|facebook-history|facebook-restore|manual upload|Manual snapshot|Drop a Meta/i);
    }
    assert.match(script, /Facebook data last updated/);
    assert.match(script, /\/rojesh\/api\/facebook\?month=/);

    const env = {
      ...baseEnv(),
      ASSETS: {
        fetch: async (request) => {
          const url = new URL(typeof request === "string" ? request : request.url);
          if (url.pathname.startsWith("/create/facebook-uploads")) {
            return new Response(readFileSync(new URL("../create/facebook-uploads/index.html", import.meta.url), "utf8"), {
              status: 200,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            });
          }
          return new Response("missing", { status: 404 });
        },
      },
    };
    const rojeshCookie = await signInRojesh(env);
    const blocked = await worker.fetch(new Request("https://alexhawker.me/create/facebook-uploads/", {
      headers: { Cookie: rojeshCookie },
    }), env);
    assert.equal(blocked.status, 200);
    const body = await blocked.text();
    assert.match(body, /Sign in|password/i);
    assert.doesNotMatch(body, /Upload history|Upload CSV/);

    const createCookie = await signInCreate(env);
    const open = await worker.fetch(new Request("https://alexhawker.me/create/facebook-uploads/", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(open.status, 200);
    assert.match(await open.text(), /Facebook uploads/);
  });
});

describe("Rojesh API revenue scan", () => {
  it("returns views-only payloads from every /rojesh/api/* response", async () => {
    const kv = mockKv({
      "facebook:2026-12": JSON.stringify({
        month: "2026-12",
        updatedAt: "2026-12-18T10:53:00-06:00",
        lastUpdated: "2026-12-18T10:53:00-06:00",
        summary: {
          views: 1600,
          postCount: 2,
          earnings: 12.5,
          revenue: 9.25,
        },
        posts: [{ id: "1", views: 1200, earningsUsd: 12.5, rpm: 4.2 }],
        topPosts: [{
          rank: 1,
          headline: "Tennesseans lost more than $7.5 million to online shopping scams last year.",
          views: 1200,
        }],
        growthCurve: { ready: true, buckets: { "0-12h": { medianFraction: 0.2 } } },
      }),
      facebook_growth_curve: JSON.stringify({
        ready: true,
        buckets: { "0-12h": { medianFraction: 0.2, sampleCount: 12 } },
      }),
      "pay:settings:2026-12": JSON.stringify({ facebookRestricted: true }),
      "pay:rates": JSON.stringify({ nashville: 19.76, facebook: 205 }),
    });
    const env = {
      ...baseEnv(),
      UMAMI_API_KEY: "umami-test",
      DASHBOARD_KV: kv,
    };
    const cookie = await signInRojesh(env);
    const calls = mockFetch(liveUpstream);
    const cache = installCache();
    try {
      const paths = [
        "/rojesh/api/dashboard?month=2026-12",
        "/rojesh/api/facebook?month=2026-12",
        "/rojesh/api/facebook?month=2026-13",
        "/rojesh/api/facebook?month=2026-11",
        "/rojesh/api/facebook-upload",
        "/rojesh/api/facebook-history?month=2026-12",
        "/rojesh/api/facebook-restore",
        "/rojesh/api/pay-settings?month=2026-12",
        "/rojesh/api/pay-rates",
        "/rojesh/api/unknown",
      ];
      for (const path of paths) {
        const method = /upload|restore/.test(path) ? "POST" : "GET";
        const response = await worker.fetch(new Request(`https://alexhawker.me${path}`, {
          method,
          headers: { Cookie: cookie, Origin: "https://alexhawker.me", Accept: "application/json" },
        }), env);
        const payload = await response.json();
        const leaks = findRevenueLeaks(payload);
        assert.deepEqual(leaks, [], `${path} leaked ${leaks.join(", ")}`);
        if (path.startsWith("/rojesh/api/dashboard") && response.status === 200) {
          assert.equal(payload.summary.earnedBonus, undefined);
          assert.equal(payload.sites[0].bonus, undefined);
          assert.equal(payload.sites[0].goal.tier1.bonus, undefined);
          assert.equal(payload.sites[0].goal.tier1.views, 150_000);
        }
        if (path === "/rojesh/api/facebook?month=2026-12") {
          assert.equal(response.status, 200);
          assert.equal(payload.summary.views, 1600);
          assert.equal(payload.growthCurve, undefined);
          assert.equal(payload.summary.earnings, undefined);
          assert.equal(payload.posts[0].rpm, undefined);
        }
      }
    } finally {
      cache.restore();
      calls.restore();
    }
  });
});

describe("agreement pages stay free of business revenue", () => {
  it("keeps salary and bonus tiers without business earnings language", () => {
    const contract = readFileSync(new URL("../rojesh/contract/index.html", import.meta.url), "utf8");
    const goals = readFileSync(new URL("../rojesh/q1-goals/index.html", import.meta.url), "utf8");
    for (const html of [contract, goals]) {
      assert.doesNotMatch(html, /revenue|monetiz|profitable|earnings from|from ads/i);
    }
    assert.match(contract, /\$1,300/);
    assert.match(goals, /\+\$65/);
  });
});

function findRevenueLeaks(value, path = "$", field = "") {
  const leaks = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => leaks.push(...findRevenueLeaks(item, `${path}[${index}]`, field)));
    return leaks;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (KEY_RE.test(key)) leaks.push(`${path}.${key}`);
      leaks.push(...findRevenueLeaks(child, `${path}.${key}`, key));
    }
    return leaks;
  }
  if (typeof value === "string" && !CONTENT_FIELDS.has(field)) {
    if (VALUE_WORD_RE.test(value) || DOLLAR_RE.test(value)) leaks.push(`${path}=${value}`);
  }
  if (typeof value === "number" && KEY_RE.test(field)) leaks.push(`${path}=${value}`);
  return leaks;
}

function baseEnv() {
  return {
    ROJESH_PASSWORD: "secret-pass",
    CREATE_PASSWORD: "create-pass",
    DASHBOARD_KV: mockKv(),
    ASSETS: {
      fetch: async (request) => {
        const url = new URL(typeof request === "string" ? request : request.url);
        if (url.pathname === "/rojesh/monthly-dashboard/data/facebook-2026-12.json") {
          return new Response(readFileSync(new URL("../rojesh/monthly-dashboard/data/facebook-2026-12.json", import.meta.url), "utf8"), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("missing", { status: 404, headers: { "Content-Type": "text/plain" } });
      },
    },
  };
}

function liveUpstream(url, init) {
  const headers = new Headers(init?.headers || {});
  if (url.includes("api.umami.is")) {
    if (headers.get("x-umami-api-key") !== "umami-test") return json({ error: "nope" }, 401);
    if (url.includes("/stats")) {
      const pageviews = url.includes("592e7d83-2bd9-4187-85a3-cadf8cd46973") ? 172_432 : 46_250;
      return json({ pageviews, visitors: 1000, visits: 800, bounces: 100, totaltime: 50, comparison: {} });
    }
    if (url.includes("/pageviews")) {
      return json({
        pageviews: [{ x: "2026-12-01", y: 1000 }, { x: "2026-12-02 00:00:00", y: 2000 }],
        sessions: [{ x: "2026-12-01", y: 800 }],
      });
    }
    if (url.includes("/metrics")) {
      return json([
        { x: "/best-hot-chicken/", y: 3000 },
        { x: "/about/", y: 800 },
      ]);
    }
  }
  if (url.includes("/wp-json/wp/v2/categories")) {
    return json([{ id: 4, name: "Food &amp; Drink", slug: "food-and-drink", count: 6 }]);
  }
  if (url.includes("/wp-json/wp/v2/posts")) {
    const origin = url.includes("realtennesseelife.com") ? "https://realtennesseelife.com" : "https://nashvilletodo.com";
    return json([{
      id: 9,
      slug: "best-hot-chicken",
      link: `${origin}/best-hot-chicken/`,
      title: { rendered: "Nashville hot chicken" },
      categories: [4],
    }]);
  }
  return json({ error: `unexpected ${url}` }, 500);
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push({ url, init });
    return handler(url, init);
  };
  calls.restore = () => {
    globalThis.fetch = original;
  };
  return calls;
}

function installCache() {
  const store = new Map();
  const original = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(request) {
        const hit = store.get(request.url);
        return hit ? hit.clone() : undefined;
      },
      async put(request, response) {
        store.set(request.url, response.clone());
      },
    },
  };
  return {
    restore() {
      globalThis.caches = original;
    },
  };
}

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

async function signInRojesh(env) {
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
    body: new URLSearchParams({ password: "create-pass", next: "/create/" }),
  }), env);
  assert.equal(response.status, 303);
  return (response.headers.get("Set-Cookie") || "").split(";")[0];
}
