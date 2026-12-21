import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import "./test-polyfill.mjs";
import worker from "./worker.js";
import { handlePartnershipApply } from "./partnership-apply.js";

const VALID = {
  name: "Jordan Lee",
  email: "jordan@example.com",
  pages: "https://facebook.com/examplepage",
  followers: "150K – 500K",
  monetization: "Approved & actively earning",
  earnings: "$3,000 – $10,000/mo",
  website: "https://example.com",
  about: "Local news page looking for a publishing partner.",
  website_confirm: "",
};

describe("partnership apply API", () => {
  it("saves a valid submission to KV", async () => {
    const kv = mockKv();
    const now = new Date("2026-12-21T15:47:00.000Z");
    const response = await handlePartnershipApply(applyRequest(VALID), { DASHBOARD_KV: kv }, now);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.match(body.id, /^[0-9a-f]{8}$/);

    const keys = [...kv.store.keys()];
    assert.equal(keys.length, 1);
    assert.equal(keys[0], `partnership_app:2026-12-21T15:47:00.000Z:${body.id}`);
    const saved = JSON.parse(kv.store.get(keys[0]));
    assert.equal(saved.status, "new");
    assert.equal(saved.submittedAt, "2026-12-21T15:47:00.000Z");
    assert.equal(saved.name, VALID.name);
    assert.equal(saved.email, VALID.email);
    assert.equal(saved.pages, VALID.pages);
    assert.equal(saved.about, VALID.about);
    assert.equal(saved.website, VALID.website);
  });

  it("returns validation errors for missing required fields", async () => {
    const kv = mockKv();
    const missingName = await handlePartnershipApply(applyRequest({ ...VALID, name: "" }), { DASHBOARD_KV: kv });
    assert.equal(missingName.status, 400);
    assert.equal((await missingName.json()).code, "MISSING_NAME");

    const badEmail = await handlePartnershipApply(applyRequest({ ...VALID, email: "not-an-email" }), { DASHBOARD_KV: kv });
    assert.equal(badEmail.status, 400);
    assert.equal((await badEmail.json()).code, "INVALID_EMAIL");

    const missingPages = await handlePartnershipApply(applyRequest({ ...VALID, pages: "  " }), { DASHBOARD_KV: kv });
    assert.equal(missingPages.status, 400);
    assert.equal((await missingPages.json()).code, "MISSING_PAGES");

    const missingAbout = await handlePartnershipApply(applyRequest({ ...VALID, about: "" }), { DASHBOARD_KV: kv });
    assert.equal(missingAbout.status, 400);
    assert.equal((await missingAbout.json()).code, "MISSING_ABOUT");
    assert.equal(kv.store.size, 0);
  });

  it("silently accepts a filled honeypot without saving", async () => {
    const kv = mockKv();
    const response = await handlePartnershipApply(
      applyRequest({ ...VALID, website_confirm: "https://spam.example" }),
      { DASHBOARD_KV: kv },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(kv.store.size, 0);
  });

  it("rejects a bad origin", async () => {
    const kv = mockKv();
    const response = await handlePartnershipApply(
      applyRequest(VALID, { Origin: "https://evil.example" }),
      { DASHBOARD_KV: kv },
    );
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "BAD_ORIGIN");
    assert.equal(kv.store.size, 0);
  });

  it("rejects methods other than POST", async () => {
    const response = await handlePartnershipApply(
      new Request("https://alexhawker.me/api/partnership-apply", { method: "GET" }),
      { DASHBOARD_KV: mockKv() },
    );
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("Allow"), "POST");
    assert.equal((await response.json()).code, "METHOD_NOT_ALLOWED");
  });

  it("returns 503 when DASHBOARD_KV is missing", async () => {
    const response = await handlePartnershipApply(applyRequest(VALID), {});
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "KV_NOT_CONFIGURED");
  });

  it("routes POST /api/partnership-apply through the worker", async () => {
    const kv = mockKv();
    const env = { ASSETS: assets(), DASHBOARD_KV: kv };
    const saved = await worker.fetch(applyRequest(VALID), env);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).ok, true);
    assert.equal(kv.store.size, 1);

    const method = await worker.fetch(new Request("https://alexhawker.me/api/partnership-apply"), env);
    assert.equal(method.status, 405);

    const home = await worker.fetch(new Request("https://alexhawker.me/"), env);
    assert.equal(home.status, 200);
    assert.equal(await home.text(), "asset");
  });
});

describe("public publishing pages", () => {
  const home = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const landing = readFileSync(new URL("../publishing-management/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../publishing-management/style.css", import.meta.url), "utf8");
  const script = readFileSync(new URL("../publishing-management/apply.js", import.meta.url), "utf8");

  it("links the homepage to publishing management and never mentions the private section", () => {
    assert.match(home, /Full Service Publishing Management/);
    assert.match(home, /href="\/publishing-management\/"/);
    assert.match(home, /badge-live/);
    assert.match(home, /You own the page\. We run it\. 50\/50 revenue share\./);
    assert.match(home, /Full Service Publishing Management and X are live/);
    assert.doesNotMatch(home, /rojesh/i);
    assert.doesNotMatch(landing, /rojesh/i);
    assert.doesNotMatch(css, /rojesh/i);
    assert.doesNotMatch(script, /rojesh/i);
  });

  it("includes the landing page sections, form, and apply script", () => {
    assert.match(landing, /You Own It\. We Run It\. We Grow It Together\./);
    assert.match(landing, /Own a Facebook Page Without Having to Run It/);
    assert.match(landing, /We Handle the Entire Publishing Operation/);
    assert.match(landing, /A Partnership, Not an Agency/);
    assert.match(landing, /What Could Your Publishing Business Earn\?/);
    assert.match(landing, /Who Is This Partnership For\?/);
    assert.match(landing, /How It Works/);
    assert.match(landing, /Built by Publishers, for Publishers/);
    assert.match(landing, /Meet the Founder: Alex Hawker/);
    assert.match(landing, /Frequently Asked Questions/);
    assert.match(landing, /You've Built the Audience\. Let Us Do the Work\./);
    assert.match(landing, /Building a successful Facebook page is hard work\. Keeping it successful is even harder\./);
    assert.match(landing, /Most agencies charge you a monthly fee regardless of the results they deliver\./);
    assert.match(landing, /We're digital publishers ourselves\./);
    assert.match(landing, /I'm not a marketing agency owner who decided to get into Facebook publishing\. I'm a digital publisher myself\./);
    assert.match(landing, /Are there any upfront costs or monthly fees\?/);
    assert.match(landing, /Do you accept every application\?/);
    assert.match(landing, /id="apply"/);
    assert.match(landing, /website_confirm/);
    assert.match(landing, /\/assets\/alex-hawker\.jpg/);
    assert.match(script, /\/api\/partnership-apply/);
    assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  });
});

function applyRequest(body, extraHeaders = {}) {
  return new Request("https://alexhawker.me/api/partnership-apply", {
    method: "POST",
    headers: {
      Origin: "https://alexhawker.me",
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

function mockKv() {
  const store = new Map();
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
  };
}

function assets() {
  return {
    fetch: async () => new Response("asset", { status: 200, headers: { "Content-Type": "text/html" } }),
  };
}
