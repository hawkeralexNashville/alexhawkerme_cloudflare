import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import "./test-polyfill.mjs";
import worker from "./worker.js";
import {
  FACEBOOK_GOAL,
  NASHVILLE_GOAL,
  REALTN_GOAL,
  assemblePay,
  basePaySchedule,
  bonusFor,
  daysInMonth,
  describeBonus,
  facebookBonus,
  isLeapYear,
  projectViews,
  secondPayday,
  settingsKvKey,
} from "../js/rojesh-pay.js";

describe("rojesh pay bonus math", () => {
  it("pays nothing below target", () => {
    assert.equal(bonusFor(0, NASHVILLE_GOAL), 0);
    assert.equal(bonusFor(149_999, NASHVILLE_GOAL), 0);
    assert.equal(bonusFor(39_999, REALTN_GOAL), 0);
    assert.equal(bonusFor(14_999_999, FACEBOOK_GOAL), 0);
  });

  it("pays the target bonus at exactly target and between target and stretch", () => {
    assert.equal(bonusFor(150_000, NASHVILLE_GOAL), 65);
    assert.equal(bonusFor(157_500, NASHVILLE_GOAL), 65);
    assert.equal(bonusFor(164_999, NASHVILLE_GOAL), 65);
    assert.equal(bonusFor(40_000, REALTN_GOAL), 10);
    assert.equal(bonusFor(42_000, REALTN_GOAL), 10);
    assert.equal(bonusFor(15_000_000, FACEBOOK_GOAL), 50);
    assert.equal(bonusFor(15_500_000, FACEBOOK_GOAL), 50);
  });

  it("lets stretch replace target instead of stacking", () => {
    assert.equal(bonusFor(165_000, NASHVILLE_GOAL), 140);
    assert.notEqual(bonusFor(165_000, NASHVILLE_GOAL), 65 + 140);
    assert.equal(bonusFor(45_000, REALTN_GOAL), 20);
    assert.equal(bonusFor(16_000_000, FACEBOOK_GOAL), 100);
  });

  it("counts only full Nashville increments at 165,999 vs 166,000", () => {
    assert.equal(bonusFor(165_999, NASHVILLE_GOAL), 140);
    assert.equal(bonusFor(166_000, NASHVILLE_GOAL), 145);
    const almost = describeBonus(165_999, NASHVILLE_GOAL);
    assert.equal(almost.next.kind, "overage");
    assert.equal(almost.next.viewsNeeded, 1);
    const next = describeBonus(166_000, NASHVILLE_GOAL);
    assert.equal(next.next.viewsNeeded, 1_000);
  });

  it("keeps paying past stretch with no cap", () => {
    assert.equal(bonusFor(200_000, NASHVILLE_GOAL), 315);
    assert.equal(bonusFor(1_000_000, NASHVILLE_GOAL), 140 + 835 * 5);
    assert.equal(bonusFor(80_000, REALTN_GOAL), 20 + 35 * 2);
    assert.equal(bonusFor(20_000_000, FACEBOOK_GOAL), 100 + 4 * 50);
  });

  it("zeros the Facebook bonus when the restriction toggle is on", () => {
    const open = facebookBonus(17_000_000, false);
    assert.equal(open.earned, 150);
    const restricted = facebookBonus(17_000_000, true);
    assert.equal(restricted.earned, 0);
    assert.equal(restricted.restricted, true);
    const pay = assemblePay({
      month: "2026-11",
      now: new Date("2026-12-18T18:00:00.000Z"),
      nashvilleViews: 150_000,
      realtnViews: 40_000,
      facebookViews: 17_000_000,
      facebookRestricted: true,
    });
    assert.equal(pay.properties.facebook.earned, 0);
    assert.equal(pay.properties.nashville.earned, 65);
    assert.equal(pay.closedTotal, 1300 + 65 + 10);
  });
});

describe("base pay calendar", () => {
  it("puts the February second payment on the last day of the month", () => {
    assert.equal(secondPayday(2026, 2), 28);
    assert.equal(secondPayday(2026, 1), 30);
    assert.equal(secondPayday(2026, 4), 30);
    const feb = basePaySchedule("2026-02", new Date("2026-02-28T18:00:00.000Z"));
    assert.equal(feb.payments[1].day, 28);
    assert.equal(feb.payments[1].due, true);
    const before = basePaySchedule("2026-02", new Date("2026-02-27T18:00:00.000Z"));
    assert.equal(before.payments[1].due, false);
    assert.equal(before.dueSoFar, 650);
  });

  it("uses February 29 in a leap year", () => {
    assert.equal(isLeapYear(2024), true);
    assert.equal(isLeapYear(2025), false);
    assert.equal(isLeapYear(2028), true);
    assert.equal(daysInMonth(2024, 2), 29);
    assert.equal(secondPayday(2024, 2), 29);
    const leap = basePaySchedule("2024-02", new Date("2024-02-29T18:00:00.000Z"));
    assert.equal(leap.payments[1].day, 29);
    assert.equal(leap.payments[1].due, true);
    const day28 = basePaySchedule("2024-02", new Date("2024-02-28T18:00:00.000Z"));
    assert.equal(day28.payments[1].due, false);
  });

  it("marks the 15th payment due on the 15th in America/Chicago", () => {
    const before = basePaySchedule("2026-12", new Date("2026-12-15T05:59:00.000Z"));
    assert.equal(before.payments[0].due, false);
    const onDay = basePaySchedule("2026-12", new Date("2026-12-15T06:00:00.000Z"));
    assert.equal(onDay.payments[0].due, true);
    assert.equal(onDay.dueSoFar, 650);
  });
});

describe("straight-line projection", () => {
  it("projects current-month views from daily pace and uses actuals for a closed month", () => {
    const open = { isCurrent: true, daysElapsed: 10, daysInMonth: 31 };
    assert.equal(projectViews(50_000, open), 155_000);
    const closed = { isCurrent: false, daysElapsed: 30, daysInMonth: 30 };
    assert.equal(projectViews(50_000, closed), 50_000);
  });
});

describe("create gate", () => {
  it("shows the login for /create without a cookie and fails closed without CREATE_PASSWORD", async () => {
    const missing = await worker.fetch(new Request("https://alexhawker.me/create/"), {
      ASSETS: assets(),
    });
    assert.equal(missing.status, 503);
    assert.match(await missing.text(), /not configured/);

    const env = { CREATE_PASSWORD: "create-pass", ROJESH_PASSWORD: "secret-pass", ASSETS: assets() };
    const locked = await worker.fetch(new Request("https://alexhawker.me/create/"), env);
    assert.equal(locked.status, 200);
    assert.match(await locked.text(), /Sign in/);
    assert.equal(locked.headers.get("X-Robots-Tag"), "noindex, nofollow");
  });

  it("does not let the Rojesh password or cookie open /create", async () => {
    const env = {
      CREATE_PASSWORD: "create-pass",
      ROJESH_PASSWORD: "secret-pass",
      ASSETS: assets(),
    };
    const wrong = await worker.fetch(new Request("https://alexhawker.me/create/", {
      method: "POST",
      headers: { Origin: "https://alexhawker.me", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "secret-pass", next: "/create/" }),
    }), env);
    assert.equal(wrong.status, 401);

    const rojeshCookie = await signInRojesh(env);
    const blocked = await worker.fetch(new Request("https://alexhawker.me/create/rojesh-pay/", {
      headers: { Cookie: rojeshCookie },
    }), env);
    assert.equal(blocked.status, 200);
    assert.match(await blocked.text(), /Sign in/);
  });

  it("opens /create with CREATE_PASSWORD and keeps /rojesh on its own password", async () => {
    let assetCalls = 0;
    const env = {
      CREATE_PASSWORD: "create-pass",
      ROJESH_PASSWORD: "secret-pass",
      ASSETS: {
        fetch() {
          assetCalls += 1;
          return new Response("<html>create-page</html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        },
      },
    };
    const cookie = await signInCreate(env);
    assert.match(cookie, /^create_session=/);
    const open = await worker.fetch(new Request("https://alexhawker.me/create/rojesh-pay/", {
      headers: { Cookie: cookie },
    }), env);
    assert.equal(open.status, 200);
    assert.match(await open.text(), /create-page/);
    assert.equal(assetCalls, 1);

    const rojeshLocked = await worker.fetch(new Request("https://alexhawker.me/rojesh/", {
      headers: { Cookie: cookie },
    }), env);
    assert.match(await rojeshLocked.text(), /Sign in/);

    const rojeshCookie = await signInRojesh(env);
    const rojeshOpen = await worker.fetch(new Request("https://alexhawker.me/rojesh/", {
      headers: { Cookie: rojeshCookie },
    }), env);
    assert.equal(rojeshOpen.status, 200);
    assert.match(await rojeshOpen.text(), /create-page/);
  });

  it("rejects pay settings without the create session and keeps Rojesh out", async () => {
    const env = {
      CREATE_PASSWORD: "create-pass",
      ROJESH_PASSWORD: "secret-pass",
      DASHBOARD_KV: mockKv(),
      ASSETS: assets(),
    };
    const anonymous = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-settings?month=2026-12"), env);
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.json()).code, "UNAUTHENTICATED");

    const rojeshCookie = await signInRojesh(env);
    const rojeshRead = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-settings?month=2026-12", {
      headers: { Cookie: rojeshCookie },
    }), env);
    assert.equal(rojeshRead.status, 401);

    const createCookie = await signInCreate(env);
    const saved = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-settings", {
      method: "PUT",
      headers: {
        Cookie: createCookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ month: "2026-12", facebookRestricted: true }),
    }), env);
    assert.equal(saved.status, 200);
    const body = await saved.json();
    assert.equal(body.facebookRestricted, true);
    assert.equal(env.DASHBOARD_KV.store.has(settingsKvKey("2026-12")), true);

    const read = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-settings?month=2026-12", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal((await read.json()).facebookRestricted, true);
  });

  it("lets the create session read the existing dashboard and Facebook APIs", async () => {
    const env = {
      CREATE_PASSWORD: "create-pass",
      ROJESH_PASSWORD: "secret-pass",
      ASSETS: assets(),
    };
    const createCookie = await signInCreate(env);
    const viaCreate = await worker.fetch(new Request("https://alexhawker.me/create/api/dashboard", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(viaCreate.status, 503);
    assert.equal((await viaCreate.json()).code, "MISSING_UMAMI_KEY");

    const viaRojesh = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/dashboard", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(viaRojesh.status, 503);

    const anonymous = await worker.fetch(new Request("https://alexhawker.me/create/api/dashboard"), env);
    assert.equal(anonymous.status, 401);
  });
});

describe("create pages", () => {
  it("keeps /create off the homepage and marks the private pages noindex", () => {
    const home = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const hub = readFileSync(new URL("../create/index.html", import.meta.url), "utf8");
    const pay = readFileSync(new URL("../create/rojesh-pay/index.html", import.meta.url), "utf8");
    const script = readFileSync(new URL("../create/rojesh-pay/pay.js", import.meta.url), "utf8");
    assert.doesNotMatch(home, /\/create/i);
    assert.doesNotMatch(home, /rojesh/i);
    assert.match(hub, /noindex, nofollow/);
    assert.match(hub, /href="\/create\/rojesh-pay\/"/);
    assert.match(pay, /noindex, nofollow/);
    assert.match(pay, /Rojesh Bhattaari|Rojesh pay/);
    assert.match(script, /Umami estimate; final payout uses GA4/);
    assert.match(script, /\/create\/api\/dashboard/);
    assert.match(script, /\/create\/api\/facebook-upload/);
    assert.match(script, /\/create\/api\/pay-settings/);
    assert.match(script, /Page was restricted this month/);
  });
});

function assets() {
  return {
    fetch: async () => new Response("asset", { status: 200, headers: { "Content-Type": "text/html" } }),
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
  };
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
  const cookie = response.headers.get("Set-Cookie") || "";
  assert.match(cookie, /^create_session=/);
  assert.match(cookie, /Path=\/create/);
  return cookie.split(";")[0];
}

async function signInRojesh(env) {
  const response = await worker.fetch(new Request("https://alexhawker.me/rojesh/", {
    method: "POST",
    headers: {
      Origin: "https://alexhawker.me",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ password: "secret-pass", next: "/rojesh/" }),
  }), env);
  assert.equal(response.status, 303);
  const cookie = response.headers.get("Set-Cookie") || "";
  assert.match(cookie, /^rojesh_session=/);
  return cookie.split(";")[0];
}
