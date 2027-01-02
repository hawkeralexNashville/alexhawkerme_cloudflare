import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import "./test-polyfill.mjs";
import worker from "./worker.js";
import {
  DEFAULT_RATES,
  FACEBOOK_GOAL,
  NASHVILLE_GOAL,
  REALTN_GOAL,
  assemblePay,
  basePaySchedule,
  blogRevenue,
  bonusFor,
  compareWhatIf,
  currentMonthKey,
  daysInMonth,
  describeBonus,
  facebookBonus,
  facebookRevenue,
  isLeapYear,
  bonusFormula,
  projectViews,
  projectedPayBreakdown,
  tierReachedLabel,
  ratesKvKey,
  recentMonthKeys,
  secondPayday,
  settingsKvKey,
  whatIfDefaults,
  whatIfPay,
  whatIfRevenue,
  whatIfSliderMax,
} from "../js/rojesh-pay.js";
import { handleDashboardRequest, parseMonthParam } from "./dashboard.js";
import { handleFacebookGet } from "./facebook-api.js";
import { handlePayRatesGet } from "./pay-rates.js";
import { handlePaySettingsGet } from "./pay-settings.js";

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

describe("blog baseline blend", () => {
  it("uses the usual-month baseline on day 1 and actuals for a closed month", () => {
    const day1 = { isCurrent: true, todayDay: 1, daysElapsed: 1, daysInMonth: 31 };
    assert.equal(projectViews(4_200, day1, { baselineViews: NASHVILLE_GOAL.baseline.views }), 135_000);
    const closed = { isCurrent: false, todayDay: 31, daysElapsed: 31, daysInMonth: 31 };
    assert.equal(projectViews(50_000, closed, { baselineViews: NASHVILLE_GOAL.baseline.views }), 50_000);
  });
});

describe("January rollover", () => {
  const jan1 = new Date("2027-01-01T18:00:00.000Z");
  const stillDecember = new Date("2027-01-01T05:30:00.000Z");

  it("treats January 1 in America/Chicago as a new month and keeps December selectable", () => {
    assert.equal(currentMonthKey(stillDecember), "2026-12");
    assert.equal(currentMonthKey(jan1), "2027-01");
    const months = recentMonthKeys(jan1, 24);
    assert.equal(months[0], "2027-01");
    assert.equal(months.includes("2026-12"), true);
    assert.equal(parseMonthParam("2027-01", jan1).month, "2027-01");
    assert.equal(parseMonthParam("2026-12", jan1).month, "2026-12");
    assert.equal(parseMonthParam("2027-01", stillDecember).error, "month is in the future");
  });

  it("shows $0 bonuses and unpaid base on January 1 with one day of views and no Facebook CSV", () => {
    const pay = assemblePay({
      month: "2027-01",
      now: jan1,
      nashvilleViews: 4_200,
      realtnViews: 1_100,
      facebookViews: 0,
      facebookAvailable: false,
    });
    assert.equal(pay.context.isCurrent, true);
    assert.equal(pay.context.todayDay, 1);
    assert.equal(pay.base.dueSoFar, 0);
    assert.equal(pay.base.payments[0].due, false);
    assert.equal(pay.base.payments[1].due, false);
    assert.equal(pay.properties.nashville.earned, 0);
    assert.equal(pay.properties.realtn.earned, 0);
    assert.equal(pay.properties.facebook.earned, 0);
    assert.equal(pay.properties.facebook.available, false);
    assert.equal(pay.bonusesSoFar, 0);
    assert.equal(pay.totalSoFar, 0);
    assert.equal(pay.isFinal, false);
    const december = assemblePay({
      month: "2026-12",
      now: jan1,
      nashvilleViews: 158_420,
      realtnViews: 41_860,
      facebookViews: 15_420_000,
      facebookAvailable: true,
    });
    assert.equal(december.context.isClosed, true);
    assert.equal(december.base.dueSoFar, 1300);
    assert.equal(december.closedTotal, 1300 + 65 + 10 + 50);
  });

  it("lets the January APIs load with no Facebook snapshot and default pay settings", async () => {
    assert.equal(parseMonthParam("", jan1).month, "2027-01");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.includes("/stats")) {
        return jsonResponse({ pageviews: 4200, visitors: 800, visits: 900, bounces: 10, totaltime: 100 });
      }
      if (href.includes("/pageviews")) {
        return jsonResponse({ pageviews: [{ x: "2027-01-01", y: 4200 }], sessions: [{ x: "2027-01-01", y: 900 }] });
      }
      if (href.includes("/metrics") || href.includes("/categories") || href.includes("/posts")) {
        return jsonResponse([]);
      }
      return jsonResponse({});
    };
    try {
      const dashboard = await handleDashboardRequest(
        new Request("https://alexhawker.me/create/api/dashboard?month=2027-01"),
        { UMAMI_API_KEY: "k" },
        jan1,
      );
      assert.equal(dashboard.status, 200);
      const dashBody = await dashboard.json();
      assert.equal(dashBody.month, "2027-01");
      assert.equal(dashBody.isCurrent, true);
      assert.equal(dashBody.sites[0].stats.pageviews, 4200);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const facebook = await handleFacebookGet(
      new Request("https://alexhawker.me/create/api/facebook?month=2027-01"),
      {
        DASHBOARD_KV: mockKv({
          "facebook:2026-12": JSON.stringify({
            month: "2026-12",
            summary: { views: 15_420_000, postCount: 228 },
          }),
        }),
        ASSETS: {
          fetch: async () => new Response("missing", { status: 404 }),
        },
      },
      jan1,
    );
    assert.equal(facebook.status, 404);
    assert.equal((await facebook.json()).code, "NOT_FOUND");

    const settings = await handlePaySettingsGet(
      new Request("https://alexhawker.me/create/api/pay-settings?month=2027-01"),
      { DASHBOARD_KV: mockKv() },
      jan1,
    );
    assert.equal(settings.status, 200);
    const body = await settings.json();
    assert.equal(body.month, "2027-01");
    assert.equal(body.facebookRestricted, false);

    const decemberFacebook = await handleFacebookGet(
      new Request("https://alexhawker.me/create/api/facebook?month=2026-12"),
      {
        DASHBOARD_KV: mockKv({
          "facebook:2026-12": JSON.stringify({
            month: "2026-12",
            summary: { views: 15_420_000, postCount: 228 },
          }),
        }),
      },
      jan1,
    );
    assert.equal(decemberFacebook.status, 200);
    assert.equal((await decemberFacebook.json()).month, "2026-12");
  });
});

describe("what-if pay model", () => {
  it("uses the same stretch-replaces-target rules and full increments", () => {
    const below = whatIfPay({ nashvilleViews: 149_000, realtnViews: 39_000, facebookViews: 14_000_000 });
    assert.equal(below.properties.nashville.earned, 0);
    assert.equal(below.properties.nashville.tier, "Below target");
    assert.equal(below.total, 1300);

    const target = whatIfPay({ nashvilleViews: 150_000, realtnViews: 40_000, facebookViews: 15_000_000 });
    assert.equal(target.properties.nashville.earned, 65);
    assert.equal(target.properties.realtn.earned, 10);
    assert.equal(target.properties.facebook.earned, 50);
    assert.equal(target.bonuses, 125);
    assert.equal(target.total, 1425);

    const stretch = whatIfPay({ nashvilleViews: 166_000, realtnViews: 46_000, facebookViews: 17_000_000 });
    assert.equal(stretch.properties.nashville.earned, 145);
    assert.equal(stretch.properties.nashville.tier, "Stretch");
    assert.equal(stretch.properties.realtn.earned, 22);
    assert.equal(stretch.properties.facebook.earned, 150);
    assert.equal(stretch.total, 1300 + 145 + 22 + 150);
  });

  it("zeros the Facebook bonus when restriction is on and keeps typed values unstepped", () => {
    const restricted = whatIfPay({
      nashvilleViews: 150_500,
      realtnViews: 40_000,
      facebookViews: 17_000_000,
      facebookRestricted: true,
    });
    assert.equal(restricted.properties.nashville.earned, 65);
    assert.equal(restricted.properties.facebook.earned, 0);
    assert.equal(restricted.properties.facebook.tier, "Restricted");
    assert.equal(restricted.total, 1300 + 65 + 10);
    assert.equal(whatIfSliderMax("nashville", 150_500), 250_000);
    assert.equal(whatIfSliderMax("nashville", 260_400), 261_000);
  });

  it("defaults sliders to projected views, or zero Facebook views when the CSV is missing", () => {
    const open = assemblePay({
      month: "2026-12",
      now: new Date("2026-12-18T18:00:00.000Z"),
      nashvilleViews: 90_000,
      realtnViews: 20_000,
      facebookViews: 8_000_000,
      facebookAvailable: true,
    });
    const defaults = whatIfDefaults(open);
    assert.equal(defaults.nashville, open.properties.nashville.projectedViews);
    assert.equal(defaults.realtn, open.properties.realtn.projectedViews);
    assert.equal(defaults.facebook, open.properties.facebook.projectedViews);

    const missing = assemblePay({
      month: "2027-01",
      now: new Date("2027-01-01T18:00:00.000Z"),
      nashvilleViews: 4_200,
      realtnViews: 1_100,
      facebookAvailable: false,
    });
    assert.deepEqual(whatIfDefaults(missing), {
      nashville: missing.properties.nashville.projectedViews,
      realtn: missing.properties.realtn.projectedViews,
      facebook: 0,
    });
  });
});

describe("what-if revenue estimate", () => {
  it("uses the default January ad rates", () => {
    assert.equal(DEFAULT_RATES.nashville, 19.76);
    assert.equal(DEFAULT_RATES.realtn, 7.41);
    assert.equal(DEFAULT_RATES.facebook, 205);
    assert.equal(DEFAULT_RATES.otherIncome, 0);
    assert.equal(blogRevenue(1_000, DEFAULT_RATES.nashville), 19.76);
    assert.equal(blogRevenue(1_000, DEFAULT_RATES.realtn), 7.41);
    assert.equal(facebookRevenue(1_000_000, DEFAULT_RATES.facebook), 205);
    const modeled = whatIfRevenue({
      nashvilleViews: 1_000,
      realtnViews: 1_000,
      facebookViews: 1_000_000,
    });
    assert.equal(modeled.properties.nashville.revenue, 19.76);
    assert.equal(modeled.properties.realtn.revenue, 7.41);
    assert.equal(modeled.properties.facebook.revenue, 205);
    assert.equal(modeled.revenue, 19.76 + 7.41 + 205);
  });

  it("lands near $5,844 for 137,000 / 34,500 / 14,060,000 views", () => {
    const modeled = whatIfRevenue({
      nashvilleViews: 137_000,
      realtnViews: 34_500,
      facebookViews: 14_060_000,
    });
    const expected = (137_000 / 1000) * 19.76 + (34_500 / 1000) * 7.41 + (14_060_000 / 1_000_000) * 205;
    assert.equal(modeled.properties.nashville.revenue, (137_000 / 1000) * 19.76);
    assert.equal(modeled.properties.realtn.revenue, (34_500 / 1000) * 7.41);
    assert.equal(modeled.properties.facebook.revenue, (14_060_000 / 1_000_000) * 205);
    assert.equal(modeled.revenue, expected);
    assert.ok(Math.abs(modeled.revenue - 5844) < 2);
    assert.equal(modeled.total, 1300);
    assert.equal(modeled.keep, expected - 1300);
  });

  it("adds other monthly income on top of the three properties", () => {
    const modeled = whatIfRevenue({
      nashvilleViews: 137_000,
      realtnViews: 34_500,
      facebookViews: 14_060_000,
      rates: { ...DEFAULT_RATES, otherIncome: 400 },
    });
    const sliderRevenue = (137_000 / 1000) * 19.76 + (34_500 / 1000) * 7.41 + (14_060_000 / 1_000_000) * 205;
    assert.equal(modeled.otherIncome, 400);
    assert.equal(modeled.revenue, sliderRevenue + 400);
    assert.equal(modeled.keep, sliderRevenue + 400 - modeled.total);
  });

  it("still counts Facebook revenue when restriction zeros the Facebook bonus", () => {
    const modeled = whatIfRevenue({
      nashvilleViews: 150_000,
      realtnViews: 40_000,
      facebookViews: 17_000_000,
      facebookRestricted: true,
    });
    assert.equal(modeled.properties.facebook.earned, 0);
    assert.equal(modeled.properties.facebook.revenue, 17 * 205);
    assert.equal(modeled.bonuses, 65 + 10);
    assert.equal(modeled.total, 1300 + 65 + 10);
    assert.equal(
      modeled.revenue,
      (150_000 / 1000) * 19.76 + (40_000 / 1000) * 7.41 + 17 * 205,
    );
  });

  it("does not show NaN for Rojesh’s share when revenue is zero", () => {
    const modeled = whatIfRevenue({
      nashvilleViews: 0,
      realtnViews: 0,
      facebookViews: 0,
      rates: { nashville: 0, realtn: 0, facebook: 0, otherIncome: 0 },
    });
    assert.equal(modeled.revenue, 0);
    assert.equal(modeled.share, null);
    assert.equal(Number.isNaN(modeled.share), false);
    assert.equal(modeled.total, 1300);
    assert.equal(modeled.keep, -1300);
    const comparison = compareWhatIf(modeled, modeled);
    assert.equal(comparison.revenue, 0);
    assert.equal(comparison.rojesh, 0);
    assert.equal(comparison.keep, 0);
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

  it("rejects pay rates without the create session and stores them globally", async () => {
    const env = {
      CREATE_PASSWORD: "create-pass",
      ROJESH_PASSWORD: "secret-pass",
      DASHBOARD_KV: mockKv(),
      ASSETS: assets(),
    };
    const anonymous = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-rates"), env);
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.json()).code, "UNAUTHENTICATED");

    const rojeshCookie = await signInRojesh(env);
    const rojeshRead = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-rates", {
      headers: { Cookie: rojeshCookie },
    }), env);
    assert.equal(rojeshRead.status, 401);

    const createCookie = await signInCreate(env);
    const defaults = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-rates", {
      headers: { Cookie: createCookie },
    }), env);
    assert.equal(defaults.status, 200);
    const defaultBody = await defaults.json();
    assert.equal(defaultBody.nashville, 19.76);
    assert.equal(defaultBody.facebook, 205);
    assert.equal(defaultBody.otherIncome, 0);

    const saved = await worker.fetch(new Request("https://alexhawker.me/create/api/pay-rates", {
      method: "PUT",
      headers: {
        Cookie: createCookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ nashville: 20, realtn: 8, facebook: 210, otherIncome: 150 }),
    }), env);
    assert.equal(saved.status, 200);
    const body = await saved.json();
    assert.equal(body.nashville, 20);
    assert.equal(body.otherIncome, 150);
    assert.equal(env.DASHBOARD_KV.store.has(ratesKvKey()), true);

    const loaded = await handlePayRatesGet(
      new Request("https://alexhawker.me/create/api/pay-rates"),
      env,
    );
    assert.equal((await loaded.json()).realtn, 8);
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
    const css = readFileSync(new URL("../create/rojesh-pay/pay.css", import.meta.url), "utf8");
    const dashboardCss = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.css", import.meta.url), "utf8");
    assert.doesNotMatch(home, /\/create/i);
    assert.doesNotMatch(home, /rojesh/i);
    assert.match(hub, /noindex, nofollow/);
    assert.match(hub, /href="\/create\/rojesh-pay\/"/);
    assert.match(hub, /href="\/create\/facebook-uploads\/"/);
    assert.match(pay, /noindex, nofollow/);
    assert.match(pay, /Rojesh Bhattaari|Rojesh pay/);
    assert.match(script, /Umami estimate; final payout uses GA4/);
    assert.match(script, /Where the projected total comes from/);
    assert.match(script, /Umami estimate; payout uses GA4/);
    assert.match(css, /\.breakdown-card/);
    assert.match(css, /\.breakdown-cards/);
    assert.match(script, /\/create\/api\/dashboard/);
    assert.match(script, /\/create\/api\/facebook-upload/);
    assert.match(script, /Upload or fix Facebook data/);
    assert.match(script, /\/create\/facebook-uploads\//);
    assert.match(script, /projectionNote|Early-month blend|Closed month/);
    assert.match(script, /facebookSnapshot/);
    assert.match(script, /\/create\/api\/pay-settings/);
    assert.match(script, /\/create\/api\/pay-rates/);
    assert.match(script, /Page was restricted this month/);
    assert.match(script, /Reset to projection/);
    assert.match(script, /Reset rates/);
    assert.match(script, /Est\. revenue/);
    assert.match(script, /Estimated business revenue/);
    assert.match(script, /You keep/);
    assert.match(script, /Estimate based on your rates/);
    assert.match(script, /No Facebook data for/);
    assert.match(script, /whatIfRevenue/);
    assert.match(css, /#app\.wrap \{[\s\S]*gap: 1\.15rem;/);
    assert.match(css, /\.whatif-card/);
    assert.match(css, /\.whatif-rates/);
    assert.match(css, /\.whatif-split-track/);
    assert.doesNotMatch(dashboardCss, /#app\.wrap \{[\s\S]*gap: 1\.15rem;/);
  });
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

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
