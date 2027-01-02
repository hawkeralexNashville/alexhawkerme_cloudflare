import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import "./test-polyfill.mjs";
import worker from "./worker.js";
import { buildSnapshot, headlineFromTitle } from "../scripts/import-facebook-csv.mjs";
import {
  buildSnapshot as buildSharedSnapshot,
  chicagoDisplay,
  classifyTopic,
  dominantMonth,
} from "./facebook-csv.js";
import {
  FACEBOOK_GOAL,
  SITES,
  assembleDashboard,
  bonusFor,
  buildDailySeries,
  buildSiteReport,
  currentMonthKey,
  dailyAverage,
  dateKeyFromPoint,
  decodeHtmlEntities,
  describeBonus,
  handleDashboardRequest,
  isLikelyPostPath,
  isUncategorizedCategory,
  monthRange,
  paceStatus,
  parseMonthParam,
  plainText,
  projectPageviews,
  queryEndAt,
  slugFromPath,
  titleFromSlug,
} from "./dashboard.js";

const NASH = SITES[0];
const REAL = SITES[1];
const NOW = new Date("2026-12-18T18:34:15.000Z");

describe("goal milestones", () => {
  it("records December baseline, target, and stretch for all three goals", () => {
    assert.equal(NASH.goal.baseline.views, 135_000);
    assert.equal(NASH.goal.tier1.views, 150_000);
    assert.equal(NASH.goal.stretch.views, 165_000);
    assert.equal(REAL.goal.baseline.views, 35_000);
    assert.equal(REAL.goal.tier1.views, 40_000);
    assert.equal(REAL.goal.stretch.views, 45_000);
    assert.equal(FACEBOOK_GOAL.baseline.views, 13_000_000);
    assert.equal(FACEBOOK_GOAL.tier1.views, 15_000_000);
    assert.equal(FACEBOOK_GOAL.stretch.views, 16_000_000);
  });

  it("does not pay a bonus for reaching Baseline", () => {
    assert.equal(bonusFor(135_000, NASH.goal), 0);
    assert.equal(bonusFor(35_000, REAL.goal), 0);
    assert.equal(bonusFor(13_000_000, FACEBOOK_GOAL), 0);
  });
});

describe("target-first pace badges", () => {
  const midMonth = { isCurrent: true, monthProgress: 0.5 };
  const lateMonth = { isCurrent: true, monthProgress: 0.95 };

  function siteAt(goal, views, projected) {
    return { stats: { pageviews: views }, projectedPageviews: projected, goal };
  }

  it("says Behind target pace before Target when projection and straight-line pace both miss", () => {
    assert.deepEqual(
      paceStatus(siteAt(NASH.goal, 50_000, 110_000), midMonth),
      { label: "Behind target pace", tone: "warn" },
    );
    assert.deepEqual(
      paceStatus(siteAt(REAL.goal, 12_000, 28_000), midMonth),
      { label: "Behind target pace", tone: "warn" },
    );
    assert.deepEqual(
      paceStatus(siteAt(FACEBOOK_GOAL, 6_000_000, 12_000_000), midMonth),
      { label: "Behind target pace", tone: "warn" },
    );
  });

  it("says On target pace when projected views reach Target or views meet straight-line Target pace", () => {
    assert.deepEqual(
      paceStatus(siteAt(NASH.goal, 60_000, 150_000), midMonth),
      { label: "On target pace", tone: "good" },
    );
    assert.deepEqual(
      paceStatus(siteAt(NASH.goal, 80_000, 120_000), midMonth),
      { label: "On target pace", tone: "good" },
    );
  });

  it("never says On stretch pace before Target is hit", () => {
    const status = paceStatus(siteAt(NASH.goal, 90_000, 180_000), midMonth);
    assert.equal(status.label, "On target pace");
    assert.notEqual(status.label, "On stretch pace");
    assert.equal(
      paceStatus(siteAt(FACEBOOK_GOAL, 8_000_000, 16_500_000), midMonth).label,
      "On target pace",
    );
  });

  it("compares against Stretch only after Target is hit", () => {
    assert.deepEqual(
      paceStatus(siteAt(NASH.goal, 150_000, 158_000), lateMonth),
      { label: "Behind stretch pace", tone: "warn" },
    );
    assert.deepEqual(
      paceStatus(siteAt(NASH.goal, 158_000, 166_000), lateMonth),
      { label: "On stretch pace", tone: "good" },
    );
    assert.deepEqual(
      paceStatus(siteAt(REAL.goal, 40_000, 42_000), lateMonth),
      { label: "Behind stretch pace", tone: "warn" },
    );
    assert.deepEqual(
      paceStatus(siteAt(FACEBOOK_GOAL, 15_200_000, 16_100_000), lateMonth),
      { label: "On stretch pace", tone: "good" },
    );
  });

  it("says Stretch hit once Stretch is reached", () => {
    assert.deepEqual(
      paceStatus(siteAt(NASH.goal, 165_000, 170_000), lateMonth),
      { label: "Stretch hit", tone: "hot" },
    );
    assert.deepEqual(
      paceStatus(siteAt(REAL.goal, 45_000, 46_000), midMonth),
      { label: "Stretch hit", tone: "hot" },
    );
    assert.deepEqual(
      paceStatus(siteAt(FACEBOOK_GOAL, 16_000_000, 16_200_000), lateMonth),
      { label: "Stretch hit", tone: "hot" },
    );
  });
});

describe("bonus math", () => {
  const cases = [
    [NASH.goal, 0, 0],
    [NASH.goal, 149_999, 0],
    [NASH.goal, 150_000, 65],
    [NASH.goal, 164_999, 65],
    [NASH.goal, 165_000, 140],
    [NASH.goal, 165_999, 140],
    [NASH.goal, 166_000, 145],
    [NASH.goal, 167_500, 150],
    [NASH.goal, -10, 0],
    [NASH.goal, Number.NaN, 0],
    [REAL.goal, 39_999, 0],
    [REAL.goal, 40_000, 10],
    [REAL.goal, 44_999, 10],
    [REAL.goal, 45_000, 20],
    [REAL.goal, 45_999, 20],
    [REAL.goal, 46_000, 22],
    [REAL.goal, 47_000, 24],
    [FACEBOOK_GOAL, 14_999_999, 0],
    [FACEBOOK_GOAL, 15_000_000, 50],
    [FACEBOOK_GOAL, 15_999_999, 50],
    [FACEBOOK_GOAL, 16_000_000, 100],
    [FACEBOOK_GOAL, 16_999_999, 100],
    [FACEBOOK_GOAL, 17_000_000, 150],
    [FACEBOOK_GOAL, 17_500_000, 150],
    [FACEBOOK_GOAL, 18_000_000, 200],
  ];

  for (const [goal, views, expected] of cases) {
    it(`${views} views pays ${expected}`, () => {
      assert.equal(bonusFor(views, goal), expected);
    });
  }

  it("stretch replaces tier 1 instead of stacking", () => {
    assert.equal(bonusFor(165_000, NASH.goal), 140);
    assert.notEqual(bonusFor(165_000, NASH.goal), 65 + 140);
    assert.equal(bonusFor(45_000, REAL.goal), 20);
    assert.notEqual(bonusFor(45_000, REAL.goal), 10 + 20);
    assert.equal(bonusFor(16_000_000, FACEBOOK_GOAL), 100);
    assert.notEqual(bonusFor(16_000_000, FACEBOOK_GOAL), 50 + 100);
  });

  it("counts Facebook overage in whole millions", () => {
    const over = describeBonus(17_500_000, FACEBOOK_GOAL);
    assert.equal(over.status, "stretch");
    assert.equal(over.earned, 150);
    assert.equal(over.uncappedBonus, 50);
    assert.equal(over.pastStretch, 1_500_000);
    assert.equal(over.next.viewsNeeded, 500_000);
    assert.equal(over.next.bonus, 50);
  });

  it("describes the next milestone and uncapped extra", () => {
    const tier = describeBonus(140_000, NASH.goal);
    assert.equal(tier.status, "none");
    assert.equal(tier.next.kind, "tier1");
    assert.equal(tier.next.viewsNeeded, 10_000);

    const stretch = describeBonus(160_000, NASH.goal);
    assert.equal(stretch.status, "tier1");
    assert.equal(stretch.earned, 65);
    assert.equal(stretch.next.viewsNeeded, 5_000);

    const over = describeBonus(166_400, NASH.goal);
    assert.equal(over.status, "stretch");
    assert.equal(over.earned, 145);
    assert.equal(over.uncappedBonus, 5);
    assert.equal(over.pastStretch, 1_400);
    assert.equal(over.next.viewsNeeded, 600);
  });
});

describe("text and paths", () => {
  it("decodes WordPress entities, including a second pass", () => {
    assert.equal(decodeHtmlEntities("Nashville&#8217;s"), "Nashville\u2019s");
    assert.equal(decodeHtmlEntities("A &#x2013; B"), "A \u2013 B");
    assert.equal(decodeHtmlEntities("A &#X2014; B"), "A \u2014 B");
    assert.equal(decodeHtmlEntities("Food &amp; Drink"), "Food & Drink");
    assert.equal(decodeHtmlEntities("Hot &ndash; Chicken"), "Hot \u2013 Chicken");
    assert.equal(decodeHtmlEntities("&amp;#8217;"), "\u2019");
    assert.equal(decodeHtmlEntities("already plain"), "already plain");
    assert.equal(decodeHtmlEntities("&nope;"), "&nope;");
    assert.equal(decodeHtmlEntities("&#999999999;"), "&#999999999;");
    assert.equal(
      plainText({ rendered: "Vanderbilt&#8217;s Main <em>Hospital</em>" }),
      "Vanderbilt\u2019s Main Hospital",
    );
  });

  it("keeps likely post slugs and drops archives, files, and utility pages", () => {
    assert.equal(isLikelyPostPath("/"), false);
    assert.equal(isLikelyPostPath("/?utm=1"), false);
    assert.equal(isLikelyPostPath("/category/food/"), false);
    assert.equal(isLikelyPostPath("/tag/nashville"), false);
    assert.equal(isLikelyPostPath("/page/2/"), false);
    assert.equal(isLikelyPostPath("/author/rojesh/"), false);
    assert.equal(isLikelyPostPath("/search/hot"), false);
    assert.equal(isLikelyPostPath("/wp-admin"), false);
    assert.equal(isLikelyPostPath("/wp-content/uploads/a.jpg"), false);
    assert.equal(isLikelyPostPath("/photo.jpg"), false);
    assert.equal(isLikelyPostPath("/best-post/amp"), false);
    assert.equal(isLikelyPostPath("/about/"), false);
    assert.equal(isLikelyPostPath("/privacy-policy"), false);
    assert.equal(isLikelyPostPath("/hello-world/"), true);
    assert.equal(isLikelyPostPath("/Hello-World/?utm=x"), true);
    assert.equal(isLikelyPostPath("https://nashvilletodo.com/best-post/"), true);
    assert.equal(slugFromPath("/hello-world"), "hello-world");
    assert.equal(titleFromSlug("a-night-on-broadway"), "A Night on Broadway");
    assert.equal(titleFromSlug("unknown-story"), "Unknown Story");
  });
});

describe("America/Chicago month windows", () => {
  it("anchors month boundaries on Central Time, including DST", () => {
    assert.equal(new Date(monthRange("2026-01", NOW).startAt).toISOString(), "2026-01-01T06:00:00.000Z");
    assert.equal(new Date(monthRange("2026-03", NOW).startAt).toISOString(), "2026-03-01T06:00:00.000Z");
    assert.equal(new Date(monthRange("2026-07", NOW).startAt).toISOString(), "2026-07-01T05:00:00.000Z");
    assert.equal(new Date(monthRange("2026-11", NOW).startAt).toISOString(), "2026-11-01T05:00:00.000Z");
    assert.equal(new Date(monthRange("2026-12", NOW).startAt).toISOString(), "2026-12-01T06:00:00.000Z");

    const november = monthRange("2026-11", NOW);
    assert.equal(november.isCurrent, false);
    assert.equal(november.endAt, Date.parse("2026-12-01T06:00:00.000Z") - 1);
    assert.equal(november.daysInMonth, 30);

    const current = monthRange("2026-12", NOW);
    assert.equal(current.isCurrent, true);
    assert.equal(current.endAt, NOW.getTime());
    assert.equal(current.today, 18);
    assert.equal(current.daysInMonth, 31);
    assert.equal(new Date(queryEndAt(current, NOW)).toISOString(), "2026-12-18T18:30:00.000Z");
  });

  it("treats the Chicago calendar month as current across the UTC date line", () => {
    const stillDecember = new Date("2027-01-01T04:00:00.000Z");
    assert.equal(currentMonthKey(stillDecember), "2026-12");
    assert.equal(monthRange("2026-12", stillDecember).isCurrent, true);
    assert.equal(monthRange("2026-12", stillDecember).today, 31);

    const stillNovember = new Date("2026-12-01T05:30:00.000Z");
    assert.equal(currentMonthKey(stillNovember), "2026-11");
    assert.equal(parseMonthParam("2026-12", stillNovember).error, "month is in the future");
    assert.equal(parseMonthParam("", NOW).month, "2026-12");
    assert.equal(parseMonthParam("2026-13", NOW).error, "month must be YYYY-MM");
    assert.equal(parseMonthParam("2019-01", NOW).error, "month is out of range");
  });

  it("projects the current pace and leaves a closed month unchanged", () => {
    const current = monthRange("2026-12", NOW);
    const expected = projectPageviews(100_000, current, { baselineViews: NASH.goal.baseline.views });
    assert.equal(projectPageviews(100_000, monthRange("2026-11", NOW), { baselineViews: NASH.goal.baseline.views }), 100_000);
    assert.equal(dailyAverage(30_000, monthRange("2026-11", NOW)), 1000);
    assert.ok(expected >= 100_000);

    const ahead = assembleDashboard({
      reports: [
        fakeReport(NASH, 100_000, current),
        fakeReport(REAL, 20_000, current),
      ],
      range: current,
      queryEnd: queryEndAt(current, NOW),
      generatedAt: NOW,
      warnings: [],
    });
    assert.equal(ahead.summary.pageviews, 120_000);
    assert.equal(ahead.summary.earnedBonus, 0);
    assert.equal(ahead.summary.projectedBonus, bonusFor(ahead.sites[0].projectedPageviews, NASH.goal) + bonusFor(ahead.sites[1].projectedPageviews, REAL.goal));
    assert.equal(ahead.sites[0].projectedPageviews, expected);
    assert.match(ahead.sites[0].projectionNote, /Blend:|usual/);
    assert.equal(ahead.isCurrent, true);
  });

  it("builds a full daily series and reads Umami dates", () => {
    const range = monthRange("2026-12", NOW);
    const series = buildDailySeries({
      pageviews: [
        { x: "2026-12-01", y: 10 },
        { x: "2026-12-02 00:00:00", y: "5" },
        { x: Date.parse("2026-12-18T18:00:00.000Z"), y: 7 },
      ],
      sessions: [{ x: "2026-12-01", y: 4 }],
    }, range);
    assert.equal(series.length, 31);
    assert.equal(series[0].pageviews, 10);
    assert.equal(series[0].sessions, 4);
    assert.equal(series[1].pageviews, 5);
    assert.equal(series[17].pageviews, 7);
    assert.equal(series[18].future, true);
    assert.equal(series[18].pageviews, null);
    assert.equal(dateKeyFromPoint(Date.parse("2026-12-01T04:00:00.000Z")), "2026-11-30");
  });
});

describe("post and category rollup", () => {
  it("matches titles, decodes entities, and ranks categories from the top posts", () => {
    const range = monthRange("2026-12", NOW);
    const report = buildSiteReport({
      site: NASH,
      stats: { pageviews: 10_000, visitors: 4_000, visits: 5_000, bounces: 1_000, totaltime: 20 },
      series: { pageviews: [], sessions: [] },
      metrics: [
        { x: "/", y: 9000 },
        { x: "/category/food/", y: 8000 },
        { x: "/best-hot-chicken/", y: 3000 },
        { x: "/best-hot-chicken", y: 500 },
        { x: "/second-post/", y: 2000 },
        { x: "/unknown-story/", y: 800 },
        { x: "/about/", y: 7000 },
        { x: "/wp-json/wp/v2/posts", y: 50 },
      ],
      wpPosts: [
        {
          id: 1,
          slug: "best-hot-chicken",
          link: "https://nashvilletodo.com/best-hot-chicken/",
          title: { rendered: "Nashville&#8217;s Best Hot Chicken &amp; Pie" },
          categories: [4, 9],
        },
        {
          id: 2,
          slug: "second-post",
          link: "https://nashvilletodo.com/second-post/",
          title: { rendered: "Second &ndash; Post" },
          categories: [4],
        },
      ],
      wpCategories: [
        { id: 4, name: "Food &amp; Drink", slug: "food-and-drink", count: 12 },
        { id: 9, name: "Music", slug: "music", count: 3 },
      ],
      range,
    });

    assert.equal(report.posts.length, 3);
    assert.equal(report.posts[0].slug, "best-hot-chicken");
    assert.equal(report.posts[0].pageviews, 3500);
    assert.equal(report.posts[0].title, "Nashville\u2019s Best Hot Chicken & Pie");
    assert.equal(report.posts[0].share, 35);
    assert.deepEqual(report.posts[0].categories.map((category) => category.name), ["Food & Drink", "Music"]);
    assert.equal(report.posts[1].title, "Second \u2013 Post");
    assert.equal(report.posts[2].matched, false);
    assert.equal(report.posts[2].title, "Unknown Story");
    assert.equal(report.posts[2].categories.length, 0);

    assert.equal(report.categories[0].name, "Food & Drink");
    assert.equal(report.categories[0].pageviews, 5500);
    assert.equal(report.categories[0].postCount, 2);
    assert.equal(report.categories[0].share, 55);
    assert.equal(report.categories[0].topPost.slug, "best-hot-chicken");
    assert.equal(report.categories[1].name, "Music");
    assert.equal(report.categories[1].pageviews, 3500);
    assert.equal(report.bonus.earned, 0);
  });

  it("drops Uncategorized from the category rollup, regardless of case", () => {
    assert.equal(isUncategorizedCategory({ name: "Uncategorized", slug: "uncategorized" }), true);
    assert.equal(isUncategorizedCategory({ name: "UNCATEGORIZED", slug: "news" }), true);
    assert.equal(isUncategorizedCategory({ name: "News", slug: "Uncategorized" }), true);
    assert.equal(isUncategorizedCategory({ name: "Food & Drink", slug: "food-and-drink" }), false);

    const report = buildSiteReport({
      site: NASH,
      stats: { pageviews: 10_000, visitors: 4_000, visits: 5_000, bounces: 1_000, totaltime: 20 },
      series: { pageviews: [], sessions: [] },
      metrics: [
        { x: "/best-hot-chicken/", y: 4000 },
        { x: "/second-post/", y: 2500 },
        { x: "/third-post/", y: 1800 },
      ],
      wpPosts: [
        {
          id: 1,
          slug: "best-hot-chicken",
          link: "https://nashvilletodo.com/best-hot-chicken/",
          title: { rendered: "Best Hot Chicken" },
          categories: [1, 4],
        },
        {
          id: 2,
          slug: "second-post",
          link: "https://nashvilletodo.com/second-post/",
          title: { rendered: "Second Post" },
          categories: [1],
        },
        {
          id: 3,
          slug: "third-post",
          link: "https://nashvilletodo.com/third-post/",
          title: { rendered: "Third Post" },
          categories: [9],
        },
      ],
      wpCategories: [
        { id: 1, name: "Uncategorized", slug: "uncategorized", count: 20 },
        { id: 4, name: "Food &amp; Drink", slug: "food-and-drink", count: 12 },
        { id: 9, name: "Music", slug: "music", count: 3 },
      ],
      range: monthRange("2026-12", NOW),
    });

    assert.deepEqual(report.categories.map((category) => category.name), ["Food & Drink", "Music"]);
    assert.equal(report.categories.some((category) => /uncategorized/i.test(category.name) || /uncategorized/i.test(category.slug)), false);
  });

  it("keeps only the top 20 paths", () => {
    const metrics = Array.from({ length: 25 }, (_, index) => ({
      x: `/post-${String(index).padStart(2, "0")}/`,
      y: 1000 - index,
    }));
    const report = buildSiteReport({
      site: REAL,
      stats: { pageviews: 50_000, visitors: 1, visits: 1, bounces: 0, totaltime: 0 },
      series: {},
      metrics,
      wpPosts: [],
      wpCategories: [],
      range: monthRange("2026-11", NOW),
    });
    assert.equal(report.posts.length, 20);
    assert.equal(report.posts[0].slug, "post-00");
    assert.equal(report.posts[19].slug, "post-19");
    assert.equal(report.bonus.earned, 20 + Math.floor((50_000 - 45_000) / 1000) * 2);
  });
});

describe("dashboard API", () => {
  it("returns the missing-key payload without calling upstream", async () => {
    const calls = mockFetch(() => {
      throw new Error("upstream should not be called");
    });
    try {
      for (const key of ["", "   ", undefined]) {
        const response = await handleDashboardRequest(request("/rojesh/api/dashboard"), { UMAMI_API_KEY: key }, NOW);
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("Cache-Control"), "private, no-store");
        assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow");
        assert.deepEqual(await response.json(), {
          error: "UMAMI_API_KEY is not configured yet",
          code: "MISSING_UMAMI_KEY",
        });
      }
      assert.equal(calls.length, 0);
    } finally {
      calls.restore();
    }
  });

  it("rejects a bad month and a future month", async () => {
    const calls = mockFetch(() => json({}));
    try {
      const bad = await handleDashboardRequest(request("/rojesh/api/dashboard?month=2026-13"), { UMAMI_API_KEY: "k" }, NOW);
      assert.equal(bad.status, 400);
      assert.equal((await bad.json()).code, "BAD_MONTH");
      const future = await handleDashboardRequest(request("/rojesh/api/dashboard?month=2027-01"), { UMAMI_API_KEY: "k" }, NOW);
      assert.equal(future.status, 400);
      assert.equal(calls.length, 0);
    } finally {
      calls.restore();
    }
  });

  it("loads both blogs, caches upstream calls, and hides the API key", async () => {
    const calls = mockFetch(liveUpstream);
    const cache = installCache();
    try {
      const response = await handleDashboardRequest(request("/rojesh/api/dashboard?month=2026-12"), {
        UMAMI_API_KEY: "umami-test",
      }, NOW);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
      assert.equal(response.headers.get("CDN-Cache-Control"), "no-store");
      assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow");
      const body = await response.json();
      assert.equal(body.month, "2026-12");
      assert.equal(body.timezone, "America/Chicago");
      assert.equal(body.window.startAt, Date.parse("2026-12-01T06:00:00.000Z"));
      assert.equal(body.dataThrough, "2026-12-18T18:30:00.000Z");
      assert.equal(body.summary.pageviews, 172_432 + 46_250);
      assert.equal(body.summary.earnedBonus, 175 + 22);
      assert.equal(body.sites[0].bonus.earned, 175);
      assert.equal(body.sites[0].bonus.uncappedBonus, 35);
      assert.equal(body.sites[1].bonus.earned, 22);
      assert.equal(body.sites[0].goal.baseline.views, 135_000);
      assert.equal(body.sites[1].goal.baseline.views, 35_000);
      assert.equal(body.sites[0].posts[0].title, "Nashville\u2019s Best Hot Chicken & Pie");
      assert.equal(body.sites[0].posts[0].pageviews, 3500);
      assert.equal(body.sites[0].categories[0].name, "Food & Drink");
      assert.equal(body.sites[0].daily[0].pageviews, 1000);
      assert.equal(body.sites[0].daily[18].future, true);

      const umami = calls.filter((call) => call.url.includes("api.umami.is"));
      assert.ok(umami.some((call) => call.url.includes(`${NASH.websiteId}/stats`)));
      assert.ok(umami.some((call) => call.url.includes(`${REAL.websiteId}/pageviews`) && call.url.includes("unit=day") && call.url.includes("America")));
      assert.ok(umami.some((call) => call.url.includes("/metrics") && call.url.includes("type=path") && call.url.includes("limit=100")));
      assert.ok(umami.every((call) => new Headers(call.init.headers).get("x-umami-api-key") === "umami-test"));
      assert.equal(JSON.stringify(body).includes("umami-test"), false);
      assert.ok(calls.some((call) => call.url.includes("slug%5B%5D=best-hot-chicken")));
      assert.ok(calls.some((call) => call.url.includes("/wp-json/wp/v2/categories")));

      const firstWave = calls.length;
      const again = await handleDashboardRequest(request("/rojesh/api/dashboard?month=2026-12"), {
        UMAMI_API_KEY: "umami-test",
      }, NOW);
      assert.equal(again.status, 200);
      await again.json();
      assert.equal(calls.length, firstWave);
      cache.restore();
    } finally {
      calls.restore();
    }
  });

  it("turns an Umami 401 into a key error and keeps a single-site failure partial", async () => {
    const denied = mockFetch(() => json({ error: { message: "Invalid API key." } }, 401));
    try {
      const response = await handleDashboardRequest(request("/rojesh/api/dashboard"), { UMAMI_API_KEY: "bad" }, NOW);
      assert.equal(response.status, 502);
      const body = await response.json();
      assert.equal(body.code, "UMAMI_UNAUTHORIZED");
      assert.equal(JSON.stringify(body).includes("bad"), false);
    } finally {
      denied.restore();
    }

    const partial = mockFetch((url, init) => {
      if (url.includes(NASH.websiteId)) return json({ message: "nope" }, 500);
      return liveUpstream(url, init);
    });
    installCache();
    try {
      const response = await handleDashboardRequest(request("/rojesh/api/dashboard"), { UMAMI_API_KEY: "umami-test" }, NOW);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.sites[0].available, false);
      assert.equal(body.sites[1].available, true);
      assert.equal(body.summary.pageviews, 46_250);
      assert.ok(body.warnings.some((warning) => warning.site === "nashville"));
    } finally {
      partial.restore();
    }
  });
});

describe("worker gate", () => {
  it("redirects the unhyphenated dashboard alias", async () => {
    const env = { ASSETS: assets() };
    for (const path of ["/rojesh/monthlydashboard", "/rojesh/monthlydashboard/"]) {
      const response = await worker.fetch(new Request(`https://alexhawker.me${path}?month=2026-11`), env);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("Location"), "/rojesh/monthly-dashboard/?month=2026-11");
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
      assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow");
    }
  });

  it("requires the rojesh cookie before it talks about Umami", async () => {
    const env = { ROJESH_PASSWORD: "secret-pass", ASSETS: assets() };
    const anonymous = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/dashboard"), env);
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.json()).code, "UNAUTHENTICATED");

    const anonymousPost = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/dashboard", { method: "POST" }), env);
    assert.equal(anonymousPost.status, 401);
    assert.equal((await anonymousPost.json()).code, "UNAUTHENTICATED");

    const cookie = await signIn(env);
    const method = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/dashboard", {
      method: "POST",
      headers: { Cookie: cookie },
    }), env);
    assert.equal(method.status, 405);
    assert.equal((await method.json()).code, "METHOD_NOT_ALLOWED");
    assert.match(method.headers.get("Content-Type"), /application\/json/);

    const missing = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/dashboard", {
      headers: { Cookie: cookie },
    }), env);
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), {
      error: "UMAMI_API_KEY is not configured yet",
      code: "MISSING_UMAMI_KEY",
    });

    const head = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/dashboard", {
      method: "HEAD",
      headers: { Cookie: cookie },
    }), env);
    assert.equal(head.status, 503);
    assert.equal(await head.text(), "");
    assert.equal(head.headers.get("X-Robots-Tag"), "noindex, nofollow");
  });

  it("still gates the pages and serves them after sign-in", async () => {
    let assetCalls = 0;
    const env = {
      ROJESH_PASSWORD: "secret-pass",
      ASSETS: {
        fetch() {
          assetCalls += 1;
          return new Response("<html>dashboard</html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        },
      },
    };
    const locked = await worker.fetch(new Request("https://alexhawker.me/rojesh/monthly-dashboard/"), env);
    assert.equal(locked.status, 200);
    assert.match(await locked.text(), /Sign in/);
    assert.equal(assetCalls, 0);

    const wrong = await worker.fetch(new Request("https://alexhawker.me/rojesh/", {
      method: "POST",
      headers: { Origin: "https://alexhawker.me", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "nope", next: "/rojesh/" }),
    }), env);
    assert.equal(wrong.status, 401);
    assert.match(await wrong.text(), /not correct/);

    const cookie = await signIn(env);
    const open = await worker.fetch(new Request("https://alexhawker.me/rojesh/monthly-dashboard/", {
      headers: { Cookie: cookie },
    }), env);
    assert.equal(open.status, 200);
    assert.match(await open.text(), /dashboard/);
    assert.equal(open.headers.get("Cache-Control"), "private, no-store");
    assert.equal(open.headers.get("X-Robots-Tag"), "noindex, nofollow");
    assert.equal(assetCalls, 1);

    const home = await worker.fetch(new Request("https://alexhawker.me/"), env);
    assert.equal(home.status, 200);
    assert.equal(assetCalls, 2);
  });
});

describe("dashboard page", () => {
  it("presents traffic milestones without bonus language or the Rojesh name", () => {
    const html = readFileSync(new URL("../rojesh/monthly-dashboard/index.html", import.meta.url), "utf8");
    const script = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.js", import.meta.url), "utf8");
    const hub = readFileSync(new URL("../rojesh/index.html", import.meta.url), "utf8");
    const css = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.css", import.meta.url), "utf8");
    assert.match(html, /<title>Pages Dashboard<\/title>/);
    assert.match(html, /<h1>Pages Dashboard<\/h1>/);
    assert.doesNotMatch(html, /Rojesh/);
    assert.doesNotMatch(html, /bonus|payout|\$/i);
    assert.match(html, /href="\/rojesh\/"/);
    assert.match(html, /action="\/rojesh\/logout"/);
    assert.match(html, /track live through Umami/);
    assert.match(html, /Facebook data last updated/);
    assert.doesNotMatch(html, /updated manually|Meta export|Upload CSV|Upload history|Restore/);
    assert.match(html, /Final monthly numbers are verified in Google Analytics and Meta/);
    assert.doesNotMatch(html, /restriction-free|GA4/);
    assert.match(html, /\/rojesh\/monthly-dashboard\/dashboard\.css/);
    assert.match(html, /\/rojesh\/monthly-dashboard\/dashboard\.js/);
    assert.match(hub, /href="\/rojesh\/monthly-dashboard\/">Pages Dashboard/);
    assert.match(script, /Pages Dashboard/);
    assert.match(script, /Nashville To Do blog views/);
    assert.match(script, /Real Tennessee blog views/);
    assert.match(script, /Real Tennessee Facebook views/);
    assert.doesNotMatch(script, /Combined blog pageviews/);
    assert.doesNotMatch(script, /Total visitors \/ viewers/);
    assert.doesNotMatch(script, /Month-end pace/);
    assert.doesNotMatch(script, /Unique visitors/);
    assert.doesNotMatch(script, /Unique viewers/);
    assert.match(script, /Daily avg pageviews/);
    assert.match(script, /Daily avg views/);
    assert.match(script, /Baseline \$\{compactViews/);
    assert.match(script, /Target \$\{compactViews/);
    assert.match(script, /Stretch \$\{compactViews/);
    assert.match(script, /Current progress/);
    assert.match(script, /13_000_000/);
    assert.match(script, /Behind target pace/);
    assert.match(script, /On target pace/);
    assert.match(script, /Behind stretch pace/);
    assert.match(script, /On stretch pace/);
    assert.match(script, /Stretch hit/);
    assert.match(script, /Dotted line: where the bar needs to be today to stay on pace for Target\./);
    assert.match(script, /data\.monthProgress \* tierPct/);
    assert.doesNotMatch(script, /On stretch pace[\s\S]{0,80}projectedPageviews >= goal\.stretch/);
    assert.match(script, /isUncategorized/);
    assert.match(script, /visibleCategories/);
    assert.match(script, /views to Target/);
    assert.match(script, /views to Stretch/);
    assert.match(script, /Both sites/);
    assert.match(script, /Top \$\{count\}/);
    assert.match(script, /Clear filter/);
    assert.match(script, /15_000_000/);
    assert.match(script, /16_000_000/);
    assert.match(script, /All Goals/);
    assert.match(script, /Blogs \(Live · Umami\)/);
    assert.match(script, /No Facebook data yet for this month/);
    assert.match(script, /Facebook data last updated/);
    assert.doesNotMatch(script, /manual upload|Upload CSV|Uploading\.\.\.|Upload history|Restore this version|facebook-upload|facebook-history|facebook-restore/);
    assert.match(script, /Early-month blend|projectionNote/);
    assert.match(script, /completed-day pace|usual month/);
    assert.match(script, /\/rojesh\/api\/facebook\?month=/);
    assert.doesNotMatch(css, /\.fb-upload|\.fb-history|\.fb-restore|\.fb-toast/);
    assert.match(script, /Google Analytics and Meta/);
    assert.doesNotMatch(script, /Rojesh|ROJESH/);
    assert.doesNotMatch(script, /bonus|signedMoney|restriction-free|sandbox/i);
    assert.doesNotMatch(script, /payout timing|bonus payout/i);
    assert.doesNotMatch(css, /font-weight:\s*(?:7|8|9)\d\d/);
    assert.match(css, /font-variant-numeric:\s*tabular-nums/);
    assert.match(css, /\.tick\.baseline/);
    assert.match(css, /\.tick\.target/);
    assert.match(css, /\.tick\.stretch/);
    assert.match(css, /--baseline:\s*#3d5a73/);
    assert.match(css, /--target:\s*#6d28d9/);
    assert.match(css, /--stretch:\s*#be185d/);
    assert.match(css, /\.flag\.baseline/);
    assert.match(css, /\.flag\.target/);
    assert.match(css, /\.flag\.stretch/);
    assert.match(css, /\.legend \.baseline-key i/);
    assert.doesNotMatch(css, /\.flag::after/);
    assert.doesNotMatch(css, /--stem-x/);
    assert.match(css, /\.legend \.pace-key i \{[^}]*border-left:\s*2px dashed var\(--pace\)/s);
    assert.match(script, /layoutMeterFlags/);
    assert.match(script, /placeFlag/);
    assert.match(script, /translateX\(-50%\)/);
    assert.match(script, /if \(current <= stretch\) return stretch \* 1\.12;/);
    assert.match(script, /return current \* 1\.06;/);
    assert.doesNotMatch(script, /stretch\.views \/ 0\.7/);
    assert.doesNotMatch(script, /placeFlag\(target, targetX, width, "before"\)/);
    assert.doesNotMatch(script, /placeFlag\(stretch, stretchX, width, "after"\)/);
    assert.match(css, /\.flag \{[^}]*font-size:\s*10\.5px/s);
    assert.match(css, /\.flag \{[^}]*padding:\s*2px 5px/s);
    assert.match(css, /\.flag \{[^}]*transform:\s*translateX\(-50%\)/s);
    assert.doesNotMatch(script, /--stem-x/);
    assert.match(script, /const pacePct = data\.isCurrent \? data\.monthProgress \* tierPct : null;/);
    assert.doesNotMatch(script, /data\.monthProgress \* stretchPct/);
    assert.match(script, /Ahead of a straight-line pace to Target/);
    assert.match(script, /Behind a straight-line pace to Target/);
    assert.match(script, /Target hit, and ahead of a straight-line pace to Stretch/);
    assert.match(script, /Target hit, and behind a straight-line pace to Stretch/);
    assert.match(script, /site\.goal\.tier1\.views \* data\.monthProgress/);
    assert.match(script, /site\.goal\.stretch\.views \* data\.monthProgress/);
  });

  it("centers Target, Baseline, and Stretch pills on their own ticks", () => {
    const script = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.js", import.meta.url), "utf8");
    const css = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.css", import.meta.url), "utf8");
    assert.match(script, /placeFlag\(target, targetPct, width\)/);
    assert.match(script, /placeFlag\(baseline, Number\(meter\.dataset\.baselinePct\), width\)/);
    assert.match(script, /placeFlag\(stretch, stretchPct, width\)/);
    assert.match(script, /flag\.style\.left = `\$\{tickPct\}%`/);
    assert.match(script, /translateX\(-50%\)/);
    assert.match(script, /keepBelowFlagsApart\(baseline, stretch, width\)/);
    assert.match(css, /@media \(max-width: 720px\) \{[\s\S]*\.flag \{ font-size: 10\.5px; padding: 2px 5px; \}/);
    assert.match(css, /\.flag-row\.below \.flag\.stretch \{ top: 1\.4rem; \}/);
    assert.match(script, /max-width: 720px/);
    const nashvilleScale = 165_000 * 1.12;
    assert.equal(Math.round((165_000 / nashvilleScale) * 1000) / 10, 89.3);
    assert.ok((150_000 / nashvilleScale) * 100 > 80);
    assert.ok((135_000 / nashvilleScale) * 100 > 70);
    const facebookScale = 16_000_000 * 1.12;
    assert.equal(Math.round((16_000_000 / facebookScale) * 1000) / 10, 89.3);
    const todayPct = ((150_000 * 0.5) / nashvilleScale) * 100;
    assert.equal(Math.round(todayPct * 10) / 10, 40.6);
  });

  it("explains the dotted Today pace line only while that marker is shown", () => {
    const script = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.js", import.meta.url), "utf8");
    const css = readFileSync(new URL("../rojesh/monthly-dashboard/dashboard.css", import.meta.url), "utf8");
    const html = readFileSync(new URL("../rojesh/monthly-dashboard/index.html", import.meta.url), "utf8");
    const note = "Dotted line: where the bar needs to be today to stay on pace for Target.";
    assert.match(script, new RegExp(note.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(script, /if \(pacePct == null\) return keys;/);
    assert.match(script, /class: "fine pace-note"/);
    assert.match(script, /class: "legend-block"/);
    assert.match(css, /\.legend-block \.pace-note \{[^}]*font-size:\s*0\.84rem/s);
    assert.match(css, /\.legend-block \.pace-note \{[^}]*font-weight:\s*400/s);
    assert.match(css, /\.legend-block \.pace-note \{[^}]*color:\s*var\(--muted\)/s);
    assert.doesNotMatch(script, /bonus|signedMoney/i);
    assert.doesNotMatch(css, /bonus|payout|\$/i);
    assert.doesNotMatch(html, /bonus|payout|\$/i);
    assert.equal(note.includes("$"), false);
  });
});

describe("facebook snapshot", () => {
  const raw = readFileSync(new URL("../rojesh/monthly-dashboard/data/facebook-2026-12.json", import.meta.url), "utf8");
  const snapshot = JSON.parse(raw);

  it("keeps December performance totals and drops every revenue field", () => {
    assert.equal(snapshot.month, "2026-12");
    assert.equal(snapshot.updatedAt, "2026-12-18T10:53:00-06:00");
    assert.deepEqual(snapshot.dateRange, {
      start: "2026-12-01",
      end: "2026-12-18",
      label: "Dec 1 – Dec 18, 2026",
    });
    assert.equal(snapshot.summary.postCount, 228);
    assert.equal(snapshot.summary.views, 7_853_067);
    assert.equal(snapshot.summary.viewers, 5_468_637);
    assert.equal(snapshot.summary.projectedViews, 13_524_727);
    assert.equal(snapshot.summary.dailyAverage, 436_282);
    assert.equal(snapshot.dailyViews.length, 18);
    assert.equal(snapshot.topPosts.length, 30);
    assert.equal(snapshot.topPosts[0].views, 804_467);
    assert.equal(snapshot.topPosts[0].topic, "Weather & Outdoors");
    assert.equal(
      snapshot.topics.reduce((total, topic) => total + topic.views, 0),
      snapshot.summary.views,
    );
    assert.equal(
      snapshot.postTypes.reduce((total, type) => total + type.views, 0),
      snapshot.summary.views,
    );
    assert.ok(snapshot.topPosts.every((post, index) => index === 0 || post.views <= snapshot.topPosts[index - 1].views));

    const keys = [];
    walk(snapshot, keys);
    assert.deepEqual(keys.filter((key) => /earn|monetiz|revenue|stars|\busd\b/i.test(key)), []);
    assert.equal(raw.includes("Approximate earnings"), false);
    assert.equal(raw.includes("Content monetization"), false);
    assert.equal(raw.includes("Stars (USD)"), false);
  });

  it("strips revenue columns from a future export and keeps U.S. inside a headline", () => {
    const csv = [
      "Post ID,Title,Publish time,Permalink,Post type,Views,Viewers,Interactions,Reactions,Comments,Shares,Saves,Net follows,Approximate earnings (USD),Content monetization (USD),Stars (USD)",
      "1,\"Hello U.S. Senate fans.\nThis is the second line.\",12/02/2026 09:15,https://www.facebook.com/realtennessee/posts/1,Photo,\"1,200\",800,10,8,1,1,0,-2,12.50,9.25,1.00",
      "2,\"Snow on the Smokies.\",12/03/2026 08:00,https://www.facebook.com/realtennessee/posts/2,Reel,800,700,4,3,0,1,0,1,0.03,0.03,0",
    ].join("\n");
    const built = buildSnapshot(csv, { month: "2026-12", updatedAt: "2026-12-18T10:53:00-06:00" });
    const encoded = JSON.stringify(built);
    assert.equal(built.summary.views, 2_000);
    assert.equal(built.summary.netFollows, -1);
    assert.equal(built.summary.postCount, 2);
    assert.equal(built.topPosts[0].postType, "Photo");
    assert.equal(built.topPosts[0].headline, "Hello U.S. Senate fans. This is the second line.");
    assert.equal(encoded.includes("12.50"), false);
    assert.equal(encoded.includes("9.25"), false);
    assert.equal(encoded.includes("earnings"), false);
    assert.equal(encoded.includes("monetization"), false);
    assert.equal(encoded.includes("Stars"), false);
    assert.equal(headlineFromTitle("After 16 years, the U.S. Senate passed it."), "After 16 years, the U.S. Senate passed it.");
    assert.equal(built.summary.viewers, undefined);
    assert.equal(built.topPosts[0].viewers, undefined);
    assert.equal(built.topics.some((topic) => /uncategorized/i.test(topic.name) || /uncategorized/i.test(topic.slug)), false);
  });
});

describe("facebook csv parser", () => {
  const csv = [
    "Post ID,Title,Publish time,Permalink,Post type,Views,Viewers,Interactions,Reactions,Comments,Shares,Saves,Net follows,Approximate earnings (USD)",
    "1,\"Snow on the Smokies.\",12/03/2026 08:00,https://www.facebook.com/realtennessee/posts/1,Photo,\"1,200\",800,10,8,1,1,0,1,12.50",
    "2,\"Hello neighbors.\",11/28/2026 09:15,https://www.facebook.com/realtennessee/posts/2,Text,80,70,4,3,0,1,0,0,0.03",
    "3,\"Dolly Parton sings Jolene.\",12/04/2026 10:00,https://www.facebook.com/realtennessee/posts/3,Reel,400,300,6,5,1,0,0,2,1.00",
  ].join("\n");

  it("parses Meta exports, picks the dominant month, and stamps Central Time", () => {
    assert.equal(dominantMonth(["2026-11", "2026-12", "2026-12"]), "2026-12");
    assert.equal(classifyTopic("A quiet Tuesday note.").name, "Community");
    const built = buildSharedSnapshot(csv, { now: new Date("2026-12-18T16:53:00.000Z") });
    assert.equal(built.month, "2026-12");
    assert.equal(built.summary.postCount, 2);
    assert.equal(built.summary.views, 1600);
    assert.equal(built.updatedAt, "2026-12-18T10:53:00-06:00");
    assert.equal(built.lastUpdated, built.updatedAt);
    assert.equal(built.lastUpdatedDisplay, chicagoDisplay(built.updatedAt));
    assert.match(built.lastUpdatedDisplay, /Dec 18, 2026 · 10:53 AM/);
    assert.equal(built.summary.viewers, undefined);
    assert.equal(JSON.stringify(built).includes("viewers"), false);
    assert.equal(JSON.stringify(built).includes("12.50"), false);
    assert.equal(built.topics.some((topic) => /uncategorized/i.test(topic.name)), false);
    assert.equal(built.topics.some((topic) => topic.name === "Weather & Outdoors"), true);
    assert.equal(built.topics.some((topic) => topic.name === "Music & Culture"), true);

    const november = buildSharedSnapshot(csv, { month: "2026-11", updatedAt: "2026-12-18T10:53:00-06:00" });
    assert.equal(november.month, "2026-11");
    assert.equal(november.summary.postCount, 1);
    assert.equal(november.summary.views, 80);
  });
});

describe("facebook snapshot API", () => {
  const csv = [
    "Post ID,Title,Publish time,Permalink,Post type,Views,Viewers,Interactions,Reactions,Comments,Shares,Saves,Net follows,Approximate earnings (USD),Content monetization (USD)",
    "1,\"Snow on the Smokies.\",12/03/2026 08:00,https://www.facebook.com/realtennessee/posts/1,Photo,\"1,200\",800,10,8,1,1,0,1,12.50,9.25",
    "2,\"Show off your best pictures of Tennessee!\",12/04/2026 09:00,https://www.facebook.com/realtennessee/posts/2,Text,80,70,4,3,0,1,0,0,0.03,0.03",
  ].join("\n");

  it("requires the rojesh cookie for Facebook reads and keeps uploads off the Rojesh API", async () => {
    const env = { ROJESH_PASSWORD: "secret-pass", CREATE_PASSWORD: "create-pass", ASSETS: facebookAssets() };
    const read = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/facebook?month=2026-12"), env);
    assert.equal(read.status, 401);
    assert.equal((await read.json()).code, "UNAUTHENTICATED");

    const upload = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/facebook-upload", {
      method: "POST",
      headers: { Origin: "https://alexhawker.me", "Content-Type": "text/csv" },
      body: csv,
    }), env);
    assert.equal(upload.status, 401);
    assert.equal((await upload.json()).code, "UNAUTHENTICATED");

    const cookie = await signIn(env);
    const blocked = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/facebook-upload", {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "text/csv",
      },
      body: csv,
    }), env);
    assert.equal(blocked.status, 403);
  });

  it("returns a KV snapshot when present and otherwise falls back to the static file", async () => {
    const kv = mockKv({
      "facebook:2026-12": JSON.stringify({
        month: "2026-12",
        updatedAt: "2026-12-19T08:00:00-06:00",
        lastUpdated: "2026-12-19T08:00:00-06:00",
        summary: { views: 42, postCount: 3 },
        topics: [{ name: "Weather & Outdoors", slug: "weather" }],
      }),
    });
    const env = {
      ROJESH_PASSWORD: "secret-pass",
      DASHBOARD_KV: kv,
      ASSETS: facebookAssets(),
    };
    const cookie = await signIn(env);

    const hit = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/facebook?month=2026-12", {
      headers: { Cookie: cookie },
    }), env);
    assert.equal(hit.status, 200);
    assert.equal(hit.headers.get("Cache-Control"), "no-store");
    assert.equal(hit.headers.get("X-Storage-Configured"), "true");
    const stored = await hit.json();
    assert.equal(stored.summary.views, 42);
    assert.equal(stored.storageConfigured, true);

    const fallbackEnv = {
      ROJESH_PASSWORD: "secret-pass",
      ASSETS: facebookAssets(),
    };
    const fallbackCookie = await signIn(fallbackEnv);
    const fallback = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/facebook?month=2026-12", {
      headers: { Cookie: fallbackCookie },
    }), fallbackEnv);
    assert.equal(fallback.status, 200);
    assert.equal(fallback.headers.get("Cache-Control"), "no-store");
    assert.equal(fallback.headers.get("X-Storage-Configured"), "false");
    const body = await fallback.json();
    assert.equal(body.month, "2026-12");
    assert.equal(body.summary.views, 10);
    assert.equal(body.storageConfigured, false);

    const missing = await worker.fetch(new Request("https://alexhawker.me/rojesh/api/facebook?month=2026-11", {
      headers: { Cookie: fallbackCookie },
    }), fallbackEnv);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, "NOT_FOUND");
  });

  it("rejects uploads until DASHBOARD_KV is bound, then saves a clean snapshot", async () => {
    const unbound = {
      ROJESH_PASSWORD: "secret-pass",
      CREATE_PASSWORD: "create-pass",
      ASSETS: facebookAssets(),
    };
    const unboundCookie = await signInCreate(unbound);
    const blocked = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-upload", {
      method: "POST",
      headers: {
        Cookie: unboundCookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "text/csv",
      },
      body: csv,
    }), unbound);
    assert.equal(blocked.status, 503);
    const blockedBody = await blocked.json();
    assert.equal(blockedBody.code, "KV_NOT_CONFIGURED");
    assert.match(blockedBody.error, /DASHBOARD_KV/);
    assert.equal(blockedBody.storageConfigured, false);

    const kv = mockKv();
    const env = {
      ROJESH_PASSWORD: "secret-pass",
      CREATE_PASSWORD: "create-pass",
      DASHBOARD_KV: kv,
      ASSETS: facebookAssets(),
    };
    const cookie = await signInCreate(env);
    const saved = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-upload", {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://alexhawker.me",
        "Content-Type": "text/csv",
      },
      body: csv,
    }), env);
    assert.equal(saved.status, 200);
    const snapshot = await saved.json();
    assert.equal(snapshot.month, "2026-12");
    assert.equal(snapshot.summary.postCount, 2);
    assert.equal(snapshot.summary.views, 1280);
    assert.equal(snapshot.summary.viewers, undefined);
    assert.equal(snapshot.storageConfigured, true);
    assert.equal(JSON.stringify(snapshot).includes("viewers"), false);
    assert.equal(JSON.stringify(snapshot).includes("12.50"), false);
    assert.equal(snapshot.topics.some((topic) => /uncategorized/i.test(topic.name) || /uncategorized/i.test(topic.slug)), false);
    assert.ok(kv.store.has("facebook:2026-12"));
    const stored = JSON.parse(kv.store.get("facebook:2026-12"));
    assert.equal(stored.summary.views, 1280);
    assert.equal(stored.summary.viewers, undefined);
    assert.equal(stored.topics.some((topic) => /uncategorized/i.test(topic.name)), false);

    const form = new FormData();
    form.append("file", new Blob([csv], { type: "text/csv" }), "export.csv");
    const multipart = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-upload", {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://alexhawker.me",
      },
      body: form,
    }), env);
    assert.equal(multipart.status, 200);
    assert.equal((await multipart.json()).summary.postCount, 2);

    const crossOrigin = await worker.fetch(new Request("https://alexhawker.me/create/api/facebook-upload", {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://evil.example",
        "Content-Type": "text/csv",
      },
      body: csv,
    }), env);
    assert.equal(crossOrigin.status, 403);
  });
});

describe("working agreement page", () => {
  const html = readFileSync(new URL("../rojesh/contract/index.html", import.meta.url), "utf8");

  it("states the Hawker Works LLC terms in a printable document", () => {
    assert.match(html, /2027 Working Agreement/);
    assert.match(html, /<title>2027 Working Agreement — Hawker Works LLC and Rojesh Bhattaari<\/title>/);
    assert.match(html, /Hawker Works LLC and Rojesh Bhattaari have agreed to for 2027/);
    assert.match(html, /<dt>Between<\/dt>\s*<dd>Hawker Works LLC and Rojesh Bhattaari<\/dd>/);
    assert.match(html, /<dt>Effective date<\/dt>\s*<dd>January 1, 2027<\/dd>/);
    assert.match(html, /<dt>Last updated<\/dt>\s*<dd>December 21, 2026<\/dd>/);
    assert.match(html, /<dt>Review cadence<\/dt>/);
    assert.match(html, /Alex Hawker serves as Chief Editor/);
    assert.match(html, /paid by Hawker Works LLC/);
    assert.match(html, /Hawker Works LLC pays a base salary of <strong>\$1,300 per month<\/strong>/);
    assert.match(html, /\$650 per payment/);
    assert.match(html, /Hours are no longer tracked/);
    assert.match(html, /12 paid days off per year/);
    assert.match(html, /two weeks/);
    assert.match(html, /35 pieces of content/);
    assert.match(html, /150,000 pageviews/);
    assert.match(html, /\+\$65/);
    assert.match(html, /165,000 pageviews/);
    assert.match(html, /\+\$140/);
    assert.match(html, /\+\$5, no cap/);
    assert.match(html, /40,000 pageviews/);
    assert.match(html, /\+\$10/);
    assert.match(html, /45,000 pageviews/);
    assert.match(html, /\+\$20/);
    assert.match(html, /\+\$2, no cap/);
    assert.match(html, /15,000,000 views/);
    assert.match(html, /\+\$50/);
    assert.match(html, /16,000,000 views/);
    assert.match(html, /\+\$100/);
    assert.match(html, /\$1,560 total for the month/);
    assert.match(html, /\$315 bonus/);
    assert.match(html, /\$140 \+ 35 × \$5/);
    assert.match(html, /Google Analytics \(GA4\)/);
    assert.match(html, /Meta/);
    assert.match(html, /locked through March 2027/);
    assert.match(html, /once per quarter/);
    assert.match(html, /restriction-free/);
    assert.match(html, /Mediavine’s main program/);
    assert.match(html, /Real North Carolina/);
    assert.match(html, /Nashville To Do Facebook/);
    assert.match(html, /href="\/rojesh\/"/);
    assert.match(html, /Back to Hub/);
    assert.match(html, /action="\/rojesh\/logout"/);
    assert.match(html, /Print \/ Save as PDF/);
    assert.match(html, /window\.print\(\)/);
    assert.match(html, /@media print/);
    assert.match(html, /\.toolbar\s*\{[^}]*display:\s*none !important;/);
    assert.equal(/signature/i.test(html), false);
    assert.equal(html.includes("Between</dt>\n            <dd>Alex"), false);
  });
});

describe("public card and hub", () => {
  const home = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../css/site.css", import.meta.url), "utf8");
  const hub = readFileSync(new URL("../rojesh/index.html", import.meta.url), "utf8");
  const goals = readFileSync(new URL("../rojesh/q1-goals/index.html", import.meta.url), "utf8");
  const contract = readFileSync(new URL("../rojesh/contract/index.html", import.meta.url), "utf8");
  const dashboardPage = readFileSync(new URL("../rojesh/monthly-dashboard/index.html", import.meta.url), "utf8");

  it("introduces Alex and the five actions without the private section", () => {
    assert.match(home, /<h1>Alex Hawker<\/h1>/);
    assert.doesNotMatch(home, /Aussie in Nashville/);
    assert.match(home, /<p class="meta"><a href="https:\/\/x\.com\/hawker_alex" target="_blank" rel="noopener noreferrer">@hawker_alex<\/a><\/p>/);
    assert.match(home, /@hawker_alex/);
    assert.match(home, /Five years ago, I was looking for a way to earn a little extra money outside my day job so I could send my kids to a better school\./);
    assert.match(home, /In 2022, I turned to Facebook\. Since then, I've built and monetized Facebook pages and blogs/);
    assert.match(home, /I got started because others generously shared what they knew\. Now I want to do the same for you\./);
    assert.match(home, /name="description" content="Alex Hawker builds and monetizes Facebook pages and blogs, and shares what he has learned so others can do the same\."/);
    assert.match(home, /src="\/assets\/alex-hawker\.jpg"/);
    assert.match(home, /Full Service Publishing Management/);
    assert.match(home, /href="\/publishing-management\/"/);
    assert.match(home, /Book a consultation call/);
    assert.match(home, /Make \$10k a month with a Facebook page/);
    assert.match(home, /Join my newsletter/);
    assert.match(home, /About me/);
    assert.match(home, /My story and how I got into Facebook publishing\./);
    assert.doesNotMatch(home, /Download my ebook/);
    assert.doesNotMatch(home, /Download my book/);
    assert.doesNotMatch(home, /Connect with me/);
    assert.doesNotMatch(home, /id="connect"/);
    assert.match(home, /id="book-consulting"[^>]*href="#book-consulting"/);
    assert.match(home, /id="download-ebook"[^>]*href="#download-ebook"/);
    assert.match(home, /id="newsletter"[^>]*href="#newsletter"/);
    assert.match(home, /id="about-me"[^>]*href="#about-me"/);
    assert.match(home, /id="about-me"[^>]*is-soon|is-soon"[^>]*id="about-me"/);
    assert.doesNotMatch(home, /href="\/about\/"/);
    assert.doesNotMatch(home, /class="badge/);
    assert.doesNotMatch(home, /badge-live/);
    assert.doesNotMatch(home, />Soon</);
    assert.doesNotMatch(home, />Live</);
    assert.doesNotMatch(home, /Full Service Publishing Management and X are live/);
    assert.doesNotMatch(home, /aren't hooked up yet/);
    assert.doesNotMatch(home, /Nashville · alexhawker\.me/);
    assert.doesNotMatch(home, /id="soon-note"/);
    assert.doesNotMatch(home, /class="colophon"/);

    const cardTitles = [...home.matchAll(/<span class="link-title">([^<]+)<\/span>/g)].map((match) => match[1]);
    assert.deepEqual(cardTitles, [
      "Book a consultation call",
      "Join my newsletter",
      "Make $10k a month with a Facebook page",
      "Full Service Publishing Management",
      "About me",
    ]);

    const xLinks = [...home.matchAll(/<a\b[^>]*href="https:\/\/x\.com\/hawker_alex"[^>]*>/g)];
    assert.equal(xLinks.length, 1);
    for (const match of xLinks) {
      assert.match(match[0], /target="_blank"/);
      assert.match(match[0], /rel="noopener noreferrer"/);
    }

    assert.doesNotMatch(home, /rojesh/i);
    assert.doesNotMatch(home, /\/create/i);
    assert.doesNotMatch(css, /rojesh/i);
    assert.doesNotMatch(css, /font-weight:\s*(?:bold|bolder|[7-9]00)/i);
    assert.match(css, /font-weight:\s*600/);
  });

  it("keeps the hub cards, sign-out, and the untouched document layouts", () => {
    assert.match(hub, /href="\/rojesh\/contract\/"/);
    assert.match(hub, /2027 working agreement/);
    assert.match(hub, /href="\/rojesh\/q1-goals\/"/);
    assert.match(hub, /Q1 goals/);
    assert.match(hub, /href="\/rojesh\/monthly-dashboard\/">Pages Dashboard/);
    assert.match(hub, /action="\/rojesh\/logout"/);
    assert.match(hub, />\s*Sign out\s*</);
    assert.match(goals, /href="\/rojesh\/"/);
    assert.match(goals, /Back to Hub/);
    assert.doesNotMatch(goals, /Q1 goals will be added here/);
    assert.doesNotMatch(goals, /\/css\/site\.css/);
    assert.doesNotMatch(contract, /site\.css/);
    assert.doesNotMatch(dashboardPage, /site\.css/);
  });
});

describe("Q1 2027 goals page", () => {
  const html = readFileSync(new URL("../rojesh/q1-goals/index.html", import.meta.url), "utf8");

  it("records the locked Q1 goals in a printable document", () => {
    assert.match(html, /Q1 2027 Monthly Goals/);
    assert.match(html, /<title>Q1 2027 Monthly Goals — Hawker Works LLC and Rojesh Bhattaari<\/title>/);
    assert.match(html, /<dt>Document<\/dt>\s*<dd>Q1 2027 Monthly Goals<\/dd>/);
    assert.match(html, /Hawker Works LLC \(Alex Hawker, Chief Editor\) &amp; Rojesh Bhattaari/);
    assert.match(html, /Q1 2027 \(January, February, March 2027\)/);
    assert.match(html, /<dt>Last updated<\/dt>\s*<dd>December 18, 2026<\/dd>/);
    assert.match(html, /Targets locked for Q1; reviewed together at the end of March 2027/);
    assert.match(html, /150,000 pageviews/);
    assert.match(html, /\+\$65/);
    assert.match(html, /165,000 pageviews/);
    assert.match(html, /\+\$140/);
    assert.match(html, /\+\$5, uncapped/);
    assert.match(html, /187k Oct, 168k Nov, ~137k Dec pace/);
    assert.match(html, /40,000 pageviews/);
    assert.match(html, /\+\$10/);
    assert.match(html, /45,000 pageviews/);
    assert.match(html, /\+\$20/);
    assert.match(html, /\+\$2, uncapped/);
    assert.match(html, /25k Oct, 46k Nov, ~34k Dec pace/);
    assert.match(html, /Mediavine’s main program/);
    assert.match(html, /15,000,000 views/);
    assert.match(html, /\+\$50/);
    assert.match(html, /16,000,000 views/);
    assert.match(html, /\+\$100/);
    assert.match(html, /January 2027/);
    assert.match(html, /February 2027/);
    assert.match(html, /March 2027/);
    assert.match(html, /Result \/ Bonus/);
    assert.match(html, /\$650/);
    assert.match(html, /35 pieces of original, quality content/);
    assert.match(html, /restriction-free/);
    assert.doesNotMatch(html, /monetiz|revenue|earnings|profitable/i);
    assert.match(html, /href="\/rojesh\/monthly-dashboard\/"/);
    assert.match(html, /href="\/rojesh\/contract\/"/);
    assert.match(html, /Back to Hub/);
    assert.match(html, /Print \/ Save as PDF/);
    assert.match(html, /action="\/rojesh\/logout"/);
    assert.match(html, /window\.print\(\)/);
    assert.match(html, /@media print/);
    assert.match(html, /\.toolbar\s*\{[^}]*display:\s*none !important;/);
    assert.equal(/signature/i.test(html), false);
  });
});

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

function fakeReport(site, pageviews, range) {
  return buildSiteReport({
    site,
    stats: { pageviews, visitors: 10, visits: 10, bounces: 1, totaltime: 1 },
    series: {},
    metrics: [],
    wpPosts: [],
    wpCategories: [],
    range,
  });
}

function request(path) {
  return new Request(`https://alexhawker.me${path}`);
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function liveUpstream(url, init) {
  const headers = new Headers(init?.headers || {});
  if (url.includes("api.umami.is")) {
    if (headers.get("x-umami-api-key") !== "umami-test") return json({ error: "nope" }, 401);
    if (url.includes("/stats")) {
      const pageviews = url.includes(NASH.websiteId) ? 172_432 : 46_250;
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
        { x: "/", y: 5000 },
        { x: "/category/food/", y: 4000 },
        { x: "/best-hot-chicken/", y: 3000 },
        { x: "/best-hot-chicken", y: 500 },
        { x: "/unknown-story/", y: 900 },
        { x: "/about/", y: 8000 },
        { x: "/wp-admin/", y: 100 },
        { x: "/?utm=newsletter", y: 50 },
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
      title: { rendered: "Nashville&#8217;s Best Hot Chicken &amp; Pie" },
      categories: [4],
    }]);
  }
  return json({ error: `unexpected ${url}` }, 500);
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

function assets() {
  return {
    fetch: async () => new Response("asset", { status: 200, headers: { "Content-Type": "text/html" } }),
  };
}

function facebookAssets() {
  return {
    fetch: async (request) => {
      const url = new URL(typeof request === "string" ? request : request.url);
      if (url.pathname === "/rojesh/monthly-dashboard/data/facebook-2026-12.json") {
        return new Response(JSON.stringify({
          month: "2026-12",
          updatedAt: "2026-12-18T10:53:00-06:00",
          summary: { views: 10, postCount: 1 },
          topics: [{ name: "Community", slug: "community" }],
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("missing", { status: 404, headers: { "Content-Type": "text/plain" } });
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
  const cookie = response.headers.get("Set-Cookie") || "";
  assert.match(cookie, /^rojesh_session=/);
  return cookie.split(";")[0];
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
