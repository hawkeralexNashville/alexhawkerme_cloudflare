/**
 * Blog month-end projection for Nashville To Do and Real Tennessee.
 *
 * Shared by the Worker dashboard API, the pay page, and Node tests.
 * Same early-month idea as Facebook: blend completed-day pace with the
 * Baseline marker, and lean on actual pace as the month fills in.
 *
 *   w = min(1, completedDays / 14)
 *   projection = w × pace + (1 − w) × baseline
 *
 * Pace uses completed days only: pageviews through yesterday / completed days,
 * then scaled to the month. Today’s partial day is left out. With 0 completed
 * days the projection is the baseline. A closed month uses the actual total.
 * The result never falls below views so far.
 */

import { BLEND_FULL_DAYS, blendWeight } from "./facebook-projection.js";

export { BLEND_FULL_DAYS, blendWeight };

export function projectBlogMonth({
  views = 0,
  daily = null,
  baselineViews = 0,
  context = null,
} = {}) {
  const actual = safeCount(views);
  const baseline = safeCount(baselineViews);
  const daysInMonth = positiveInt(context?.daysInMonth) || 0;
  const todayDay = positiveInt(context?.todayDay ?? context?.today) || 0;
  const isCurrent = Boolean(context?.isCurrent);

  if (!isCurrent) {
    return finish({
      projectedViews: actual,
      method: "closed",
      completedDays: daysInMonth,
      blendWeight: 1,
      paceViews: actual,
      viewsThroughYesterday: actual,
      baselineViews: baseline,
    });
  }

  const completedDays = Math.max(0, todayDay - 1);
  const viewsThroughYesterday = completedViews({
    views: actual,
    daily,
    todayDay,
  });

  if (completedDays <= 0 || !(daysInMonth > 0)) {
    return finish({
      projectedViews: Math.max(actual, baseline),
      method: "baseline",
      completedDays: 0,
      blendWeight: 0,
      paceViews: baseline,
      viewsThroughYesterday: 0,
      baselineViews: baseline,
    });
  }

  const paceViews = (viewsThroughYesterday / completedDays) * daysInMonth;
  const weight = blendWeight(completedDays);
  const blended = weight * paceViews + (1 - weight) * baseline;
  return finish({
    projectedViews: Math.max(actual, safeRound(blended, baseline)),
    method: weight >= 1 ? "completed-pace" : "early-month-blend",
    completedDays,
    blendWeight: weight,
    paceViews: safeRound(paceViews, actual),
    viewsThroughYesterday,
    baselineViews: baseline,
  });
}

export function blogProjectionNote(projection) {
  if (!projection || projection.method === "closed") {
    return "Closed month: projected views equal the actual total.";
  }
  if (projection.method === "baseline" || !(projection.completedDays > 0)) {
    return `No completed days yet, so this uses the usual ${formatInt(projection.baselineViews)} month.`;
  }
  const days = projection.completedDays;
  const dayWord = days === 1 ? "day" : "days";
  const pacePct = Math.round(clamp01(projection.blendWeight) * 100);
  const usualPct = Math.max(0, 100 - pacePct);
  if (pacePct >= 100) {
    return `Blend: ${days} ${dayWord} of actual pace weighted 100%.`;
  }
  return `Blend: ${days} ${dayWord} of actual pace weighted ${pacePct}% + usual month ${usualPct}%`;
}

export function blogProjectionLabel(projection) {
  if (!projection || projection.method === "closed") return "Closed month";
  if (projection.method === "baseline") return "Usual month";
  if (projection.method === "completed-pace") return "Completed-day pace";
  return "Early-month blend";
}

function completedViews({ views, daily, todayDay }) {
  if (Array.isArray(daily) && daily.length) {
    let completed = 0;
    let todayViews = 0;
    let sawValue = false;
    for (const day of daily) {
      if (!day || day.future) continue;
      const pageviews = safeCount(day.pageviews);
      if (pageviews > 0) sawValue = true;
      const dayNumber = dayOfMonth(day.date);
      if (!(dayNumber > 0)) continue;
      if (dayNumber < todayDay) completed += pageviews;
      else if (dayNumber === todayDay) todayViews += pageviews;
    }
    const dailyTotal = completed + todayViews;
    const closeEnough = views === 0
      ? dailyTotal === 0
      : dailyTotal > 0 && Math.abs(dailyTotal - views) / views <= 0.2;
    if (closeEnough || (sawValue && dailyTotal >= views * 0.8)) return completed;
    if (todayViews > 0 && views >= todayViews) return Math.max(0, views - todayViews);
  }
  if (!(todayDay > 1)) return 0;
  return Math.max(0, Math.round(views * ((todayDay - 1) / todayDay)));
}

function finish({
  projectedViews,
  method,
  completedDays,
  blendWeight: weight,
  paceViews,
  viewsThroughYesterday,
  baselineViews,
}) {
  const projection = {
    projectedViews: Math.max(0, safeRound(projectedViews, 0)),
    method,
    completedDays: Math.max(0, Math.round(finiteNumber(completedDays))),
    blendWeight: clamp01(weight),
    paceViews: Math.max(0, safeRound(paceViews, 0)),
    viewsThroughYesterday: Math.max(0, safeRound(viewsThroughYesterday, 0)),
    baselineViews: Math.max(0, safeRound(baselineViews, 0)),
  };
  projection.label = blogProjectionLabel(projection);
  projection.note = blogProjectionNote(projection);
  return projection;
}

function dayOfMonth(value) {
  const match = String(value || "").match(/^\d{4}-\d{2}-(\d{2})$/);
  return match ? Number(match[1]) : 0;
}

function formatInt(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(Number(value) || 0));
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function safeCount(value) {
  return Math.max(0, Math.round(finiteNumber(value)));
}

function positiveInt(value) {
  const number = Math.round(finiteNumber(value));
  return number > 0 ? number : 0;
}

function safeRound(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return Math.max(0, Math.round(finiteNumber(fallback)));
  return Math.round(number);
}

function clamp01(value) {
  const number = finiteNumber(value);
  if (number <= 0) return 0;
  if (number >= 1) return 1;
  return Math.round(number * 1000) / 1000;
}
