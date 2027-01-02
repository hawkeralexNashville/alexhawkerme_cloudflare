import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BLEND_FULL_DAYS,
  blogProjectionNote,
  blendWeight,
  projectBlogMonth,
} from "../js/blog-projection.js";
import {
  NASHVILLE_GOAL,
  REALTN_GOAL,
  assemblePay,
  bonusFormula,
  projectedPayBreakdown,
  tierReachedLabel,
} from "../js/rojesh-pay.js";
import { SITES, monthRange, projectPageviews } from "./dashboard.js";

const NASH_BASELINE = NASHVILLE_GOAL.baseline.views;
const REAL_BASELINE = REALTN_GOAL.baseline.views;

function daily(pairs) {
  return pairs.map(([date, pageviews]) => ({ date, pageviews }));
}

function contextFor(iso, month = "2027-01") {
  const now = new Date(iso);
  const range = monthRange(month, now);
  return {
    now,
    range,
    context: {
      isCurrent: range.isCurrent,
      todayDay: range.today,
      daysInMonth: range.daysInMonth,
    },
  };
}

describe("blog blend constants", () => {
  it("reuses the Facebook 14-day blend window and the Baseline markers", () => {
    assert.equal(BLEND_FULL_DAYS, 14);
    assert.equal(NASH_BASELINE, 135_000);
    assert.equal(REAL_BASELINE, 35_000);
    assert.equal(SITES[0].goal.baseline.views, NASH_BASELINE);
    assert.equal(SITES[1].goal.baseline.views, REAL_BASELINE);
  });
});

describe("blog blend weights and completed days", () => {
  it("sets blend weight at day 1, day 2, day 7, day 14, and a closed month", () => {
    assert.equal(blendWeight(0), 0);
    assert.equal(blendWeight(1), 1 / 14);
    assert.equal(blendWeight(2), 2 / 14);
    assert.equal(blendWeight(7), 0.5);
    assert.equal(blendWeight(14), 1);
    assert.equal(blendWeight(21), 1);

    const day1 = projectBlogMonth({
      views: 4_500,
      daily: daily([["2027-01-01", 4_500]]),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-01T18:00:00.000Z").context,
    });
    assert.equal(day1.completedDays, 0);
    assert.equal(day1.blendWeight, 0);
    assert.equal(day1.projectedViews, NASH_BASELINE);
    assert.equal(day1.method, "baseline");

    const day2 = projectBlogMonth({
      views: 9_000,
      daily: daily([["2027-01-01", 4_500], ["2027-01-02", 4_500]]),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-02T18:00:00.000Z").context,
    });
    assert.equal(day2.completedDays, 1);
    assert.equal(day2.blendWeight, 0.071);
    assert.match(blogProjectionNote(day2), /1 day of actual pace weighted 7% \+ usual month 93%/);

    const day7 = projectBlogMonth({
      views: 31_500,
      daily: Array.from({ length: 7 }, (_, index) => ({
        date: `2027-01-0${index + 1}`,
        pageviews: 4_500,
      })),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-07T18:00:00.000Z").context,
    });
    assert.equal(day7.completedDays, 6);
    assert.equal(day7.blendWeight, 0.429);

    const day14 = projectBlogMonth({
      views: 63_000,
      daily: Array.from({ length: 14 }, (_, index) => ({
        date: `2027-01-${String(index + 1).padStart(2, "0")}`,
        pageviews: 4_500,
      })),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-14T18:00:00.000Z").context,
    });
    assert.equal(day14.completedDays, 13);
    assert.equal(day14.blendWeight, 0.929);

    const day15 = projectBlogMonth({
      views: 67_500,
      daily: Array.from({ length: 15 }, (_, index) => ({
        date: `2027-01-${String(index + 1).padStart(2, "0")}`,
        pageviews: 4_500,
      })),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-15T18:00:00.000Z").context,
    });
    assert.equal(day15.completedDays, 14);
    assert.equal(day15.blendWeight, 1);
    assert.equal(day15.projectedViews, Math.max(67_500, Math.round((63_000 / 14) * 31)));

    const closed = projectBlogMonth({
      views: 158_420,
      daily: daily([["2026-12-01", 5_000]]),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-02T18:00:00.000Z", "2026-12").context,
    });
    assert.equal(closed.method, "closed");
    assert.equal(closed.projectedViews, 158_420);
    assert.equal(closed.blendWeight, 1);
  });

  it("excludes today's partial day from the pace", () => {
    const projection = projectBlogMonth({
      views: 22_198,
      daily: daily([["2027-01-01", 18_909], ["2027-01-02", 3_289]]),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-02T18:00:00.000Z").context,
    });
    assert.equal(projection.viewsThroughYesterday, 18_909);
    assert.equal(projection.completedDays, 1);
    const pace = 18_909 * 31;
    const weight = 1 / 14;
    assert.equal(projection.paceViews, pace);
    assert.equal(projection.projectedViews, Math.round(weight * pace + (1 - weight) * NASH_BASELINE));
    assert.notEqual(projection.projectedViews, Math.round((22_198 / 2) * 31));
  });

  it("never projects below views so far", () => {
    const projection = projectBlogMonth({
      views: 180_000,
      daily: daily([["2027-01-01", 2_000], ["2027-01-02", 178_000]]),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-02T18:00:00.000Z").context,
    });
    assert.ok(projection.projectedViews >= 180_000);
    assert.equal(projection.projectedViews, 180_000);
  });

  it("keeps a New Year holiday spike from racing the month-end projection", () => {
    const nashville = projectBlogMonth({
      views: 22_198,
      daily: daily([["2027-01-01", 18_909], ["2027-01-02", 3_289]]),
      baselineViews: NASH_BASELINE,
      context: contextFor("2027-01-02T18:00:00.000Z").context,
    });
    const straightLine = Math.round((22_198 / 2) * 31);
    assert.ok(straightLine > 300_000);
    assert.ok(nashville.projectedViews < 200_000);
    assert.ok(nashville.projectedViews > NASH_BASELINE);
    assert.ok(nashville.projectedViews >= 22_198);

    const pay = assemblePay({
      month: "2027-01",
      now: new Date("2027-01-02T18:00:00.000Z"),
      nashvilleViews: 22_198,
      realtnViews: 4_682,
      nashvilleDaily: daily([["2027-01-01", 18_909], ["2027-01-02", 3_289]]),
      realtnDaily: daily([["2027-01-01", 3_912], ["2027-01-02", 770]]),
      facebookAvailable: false,
    });
    assert.equal(pay.properties.nashville.projectedViews, nashville.projectedViews);
    assert.ok(pay.projectedTotal < 2_404);
    assert.equal(
      projectPageviews(22_198, monthRange("2027-01", new Date("2027-01-02T18:00:00.000Z")), {
        daily: daily([["2027-01-01", 18_909], ["2027-01-02", 3_289]]),
        baselineViews: SITES[0].goal.baseline.views,
      }),
      nashville.projectedViews,
    );
  });
});

describe("pay breakdown formulas", () => {
  it("describes below target, target, stretch, past stretch, and restricted", () => {
    assert.equal(tierReachedLabel(149_999, NASHVILLE_GOAL), "Below target");
    assert.equal(bonusFormula(149_999, NASHVILLE_GOAL), "$0 below 150,000");
    assert.equal(tierReachedLabel(150_000, NASHVILLE_GOAL), "Target");
    assert.equal(bonusFormula(150_000, NASHVILLE_GOAL), "$65 at 150,000");
    assert.equal(tierReachedLabel(165_000, NASHVILLE_GOAL), "Stretch");
    assert.equal(bonusFormula(165_000, NASHVILLE_GOAL), "$140 at 165,000");
    assert.equal(tierReachedLabel(236_400, NASHVILLE_GOAL), "Past Stretch");
    assert.equal(bonusFormula(236_400, NASHVILLE_GOAL), "$140 + $5 × 71 full 1,000s over 165k");
    assert.equal(tierReachedLabel(17_000_000, { ...NASHVILLE_GOAL, stretch: { views: 16_000_000 }, tier1: { views: 15_000_000 }, overage: { views: 1_000_000, bonus: 50 } }, { restricted: true }), "Restricted");
    assert.equal(bonusFormula(17_000_000, REALTN_GOAL, { restricted: true }), "$0 (restricted)");

    const pay = assemblePay({
      month: "2027-01",
      now: new Date("2027-01-02T18:00:00.000Z"),
      nashvilleViews: 22_198,
      realtnViews: 4_682,
      facebookViews: 270_000,
      facebookRestricted: true,
      nashvilleDaily: daily([["2027-01-01", 18_909], ["2027-01-02", 3_289]]),
      realtnDaily: daily([["2027-01-01", 3_912], ["2027-01-02", 770]]),
    });
    const breakdown = projectedPayBreakdown(pay);
    assert.equal(breakdown.rows[0].views, 22_198);
    assert.equal(breakdown.rows[0].sourceNote, "Umami estimate; payout uses GA4");
    assert.match(breakdown.rows[0].projectionNote, /Blend: 1 day of actual pace weighted 7%/);
    assert.equal(breakdown.rows[2].projectionNote, "Early-month blend with the usual 13M month.");
    assert.equal(breakdown.rows[2].formula, "$0 (restricted)");
    assert.equal(breakdown.rows[2].tier, "Restricted");
    assert.equal(breakdown.base, 1300);
    assert.equal(breakdown.total, pay.projectedTotal);
  });
});
