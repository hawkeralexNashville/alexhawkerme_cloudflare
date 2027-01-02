import {
  DEFAULT_RATES,
  FACEBOOK_GOAL,
  NASHVILLE_GOAL,
  PAYEE_NAME,
  REALTN_GOAL,
  WHAT_IF_SLIDERS,
  assemblePay,
  clampViews,
  compareWhatIf,
  currentMonthKey,
  normalizeRates,
  parseRate,
  projectedPayBreakdown,
  ratesAreDefault,
  recentMonthKeys,
  whatIfDefaults,
  whatIfRevenue,
  whatIfSliderMax,
} from "/js/rojesh-pay.js";

const TIMEZONE = "America/Chicago";
const app = document.querySelector("#app");

const SAMPLE = {
  nashville: 22_198,
  nashvilleDaily: [
    { date: "2027-01-01", pageviews: 18_909 },
    { date: "2027-01-02", pageviews: 3_289 },
  ],
  realtn: 4_682,
  realtnDaily: [
    { date: "2027-01-01", pageviews: 3_912 },
    { date: "2027-01-02", pageviews: 770 },
  ],
  facebook: 270_000,
};

const state = {
  month: monthFromLocation(),
  sample: sampleFromLocation(),
  umami: null,
  facebook: null,
  settings: { facebookRestricted: false },
  rates: { ...DEFAULT_RATES },
  loading: false,
  saving: false,
  savingRates: false,
  facebookUploading: false,
  facebookNotice: "",
  facebookError: "",
  settingsError: "",
  ratesError: "",
  whatIf: null,
  whatIfMonth: "",
  ratesTimer: 0,
};

boot();

function boot() {
  renderSkeleton();
  load();
}

async function load() {
  state.loading = true;
  const month = state.month || currentMonthKey(new Date());
  state.month = month;
  state.whatIf = null;
  state.whatIfMonth = "";
  try {
    if (state.sample) {
      state.umami = { status: "ready", data: sampleUmami(month) };
      state.facebook = { status: "ready", data: sampleFacebook(month) };
      state.settings = { facebookRestricted: Boolean(state.settings?.facebookRestricted), month };
      state.rates = normalizeRates(state.rates);
      renderPage();
      return;
    }
    const [umami, facebook, settings, rates] = await Promise.all([
      fetchUmami(month),
      fetchFacebook(month),
      fetchSettings(month),
      fetchRates(),
    ]);
    if (umami.status === "auth" || facebook.status === "auth" || settings.status === "auth" || rates.status === "auth") {
      renderAuth();
      return;
    }
    state.umami = umami;
    state.facebook = facebook;
    state.settings = settings.status === "ready" ? settings.data : { facebookRestricted: false, month };
    if (settings.status === "error") state.settingsError = settings.message || "Pay settings could not be loaded.";
    if (rates.status === "ready") {
      state.rates = normalizeRates(rates.data);
      state.ratesError = "";
    } else if (rates.status === "error") {
      state.rates = normalizeRates(state.rates);
      state.ratesError = rates.message || "Pay rates could not be loaded. Using the values on this page.";
    }
    renderPage();
  } catch {
    renderTrouble("The pay page could not reach the server.");
  } finally {
    state.loading = false;
  }
}

async function fetchUmami(month) {
  const response = await fetch(`/create/api/dashboard?month=${encodeURIComponent(month)}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: "same-origin",
  });
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html") || response.status === 401) return { status: "auth" };
  const payload = await response.json().catch(() => ({}));
  if (payload.code === "UNAUTHENTICATED") return { status: "auth" };
  if (payload.code === "MISSING_UMAMI_KEY") return { status: "missing-key" };
  if (!response.ok) return { status: "error", message: payload.error || "The blogs could not load live stats." };
  return { status: "ready", data: payload };
}

async function fetchFacebook(month) {
  const response = await fetch(`/create/api/facebook?month=${encodeURIComponent(month)}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: "same-origin",
  });
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html") || response.status === 401) return { status: "auth" };
  if (response.status === 404) return { status: "missing" };
  const payload = await response.json().catch(() => null);
  if (payload?.code === "UNAUTHENTICATED") return { status: "auth" };
  if (!response.ok || !payload || payload.month !== month || !payload.summary) {
    return { status: "error", message: payload?.error || "The Facebook snapshot could not be loaded." };
  }
  return { status: "ready", data: payload };
}

async function fetchSettings(month) {
  const response = await fetch(`/create/api/pay-settings?month=${encodeURIComponent(month)}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: "same-origin",
  });
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html") || response.status === 401) return { status: "auth" };
  const payload = await response.json().catch(() => ({}));
  if (payload.code === "UNAUTHENTICATED") return { status: "auth" };
  if (!response.ok) return { status: "error", message: payload.error || "Pay settings could not be loaded." };
  return { status: "ready", data: payload };
}

async function fetchRates() {
  const response = await fetch("/create/api/pay-rates", {
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: "same-origin",
  });
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html") || response.status === 401) return { status: "auth" };
  const payload = await response.json().catch(() => ({}));
  if (payload.code === "UNAUTHENTICATED") return { status: "auth" };
  if (!response.ok) return { status: "error", message: payload.error || "Pay rates could not be loaded." };
  return { status: "ready", data: payload };
}

function renderSkeleton() {
  app.replaceChildren(
    el("div", { class: "skeleton", style: "height:3.2rem" }),
    el("div", { class: "summary" }, [
      el("div", { class: "skeleton" }),
      el("div", { class: "skeleton" }),
      el("div", { class: "skeleton" }),
    ]),
  );
}

function renderAuth() {
  app.replaceChildren(el("section", { class: "trouble" }, [
    el("h2", { text: "Sign in again" }),
    el("p", { text: "This session has expired. Sign in to open this page." }),
    el("a", { class: "retry", href: "/create/rojesh-pay/" }, ["Sign in"]),
  ]));
}

function renderTrouble(message) {
  const section = el("section", { class: "trouble" }, [
    el("h2", { text: "Pay didn’t load" }),
    el("p", { text: message }),
  ]);
  const button = el("button", { class: "retry", type: "button", text: "Try again" });
  button.addEventListener("click", () => load());
  section.append(button);
  app.replaceChildren(section);
}

function renderPage() {
  const month = state.month;
  const blogs = state.umami?.status === "ready" ? state.umami.data : null;
  const facebook = state.facebook?.status === "ready" ? state.facebook.data : null;
  const nashville = blogs?.sites?.find((site) => site.key === "nashville");
  const realtn = blogs?.sites?.find((site) => site.key === "realtn");
  const nashvilleViews = nashville?.available ? clampViews(nashville.stats?.pageviews) : 0;
  const realtnViews = realtn?.available ? clampViews(realtn.stats?.pageviews) : 0;
  const facebookViews = facebook ? clampViews(facebook.summary?.views) : 0;
  const facebookAvailable = Boolean(facebook);
  const pay = assemblePay({
    month,
    now: new Date(),
    nashvilleViews,
    realtnViews,
    facebookViews,
    facebookRestricted: Boolean(state.settings?.facebookRestricted),
    facebookAvailable,
    facebookSnapshot: facebook,
    nashvilleDaily: nashville?.daily || null,
    realtnDaily: realtn?.daily || null,
  });
  if (!pay) {
    renderTrouble("This month could not be read.");
    return;
  }
  syncWhatIf(pay);

  document.title = `${longMonth(month)} · Rojesh pay`;
  const nodes = [
    state.sample ? el("div", { class: "sample-banner", role: "status", text: "Sample numbers for local preview. Live payout still uses Umami, the Facebook CSV, and GA4." }) : null,
    renderFacebookBanner(),
    renderIntro(pay),
    renderMonthBar(pay),
    renderOwe(pay),
    renderProjectedBreakdown(pay),
    renderTotals(pay),
    renderBase(pay),
    renderRestrict(pay),
    renderWhatIf(pay),
    renderProperty(pay.properties.nashville, NASHVILLE_GOAL, nashville, blogs),
    renderProperty(pay.properties.realtn, REALTN_GOAL, realtn, blogs),
    renderFacebookProperty(pay.properties.facebook, facebook),
  ];
  app.replaceChildren(...nodes.filter(Boolean));
  updateFootnote(facebook);
  const select = app.querySelector("#month");
  if (select) select.value = month;
}

function renderIntro(pay) {
  return el("section", { class: "pay-intro" }, [
    el("h2", { text: `What Alex owes ${PAYEE_NAME}` }),
    el("p", { text: `${longMonth(pay.month)} · America/Chicago. Stretch replaces target. Only full increments count. Each property pays on its own.` }),
  ]);
}

function renderMonthBar(pay) {
  const select = el("select", { id: "month", "aria-label": "Month" });
  for (const month of monthOptions(pay.month)) {
    select.append(el("option", { value: month, text: longMonth(month) }));
  }
  select.value = pay.month;
  select.addEventListener("change", () => {
    state.month = select.value;
    const url = new URL(window.location.href);
    url.searchParams.set("month", state.month);
    history.replaceState(null, "", url);
    load();
  });
  const refresh = el("button", { class: "refresh", type: "button", text: "Refresh" });
  refresh.addEventListener("click", () => load());
  return el("div", { class: "switchbar" }, [
    el("div", { class: "month-controls" }, [
      el("div", { class: "control-row" }, [select, refresh]),
      el("p", { class: "stamp", text: pay.context.isCurrent ? "Current month is still open." : "This month is closed." }),
    ]),
  ]);
}

function renderOwe(pay) {
  const heading = pay.isFinal ? "You owe Rojesh" : "You owe Rojesh (not final yet)";
  const amount = pay.isFinal ? pay.closedTotal : pay.totalSoFar;
  const note = pay.isFinal
    ? `Closed month: $1,300 base plus ${money(pay.bonusesSoFar)} in bonuses.`
    : `Running total so far: ${money(pay.base.dueSoFar)} base already due plus ${money(pay.bonusesSoFar)} in bonuses. Projected month-end total is ${money(pay.projectedTotal)}.`;
  return el("section", { class: "owe" }, [
    el("article", { class: "owe-card" }, [
      el("p", { class: "eyebrow", text: pay.isFinal ? "Final for this month" : "Not final yet" }),
      el("h2", { text: heading }),
      el("p", { class: "money", text: money(amount) }),
      el("p", { class: "note", text: note }),
      pay.isFinal ? breakdown(pay) : null,
    ]),
  ]);
}

function breakdown(pay) {
  return el("ul", { class: "pay-list" }, [
    line("Base pay", money(pay.base.monthly)),
    line("Nashville To Do blog bonus", money(pay.properties.nashville.earned)),
    line("Real Tennessee blog bonus", money(pay.properties.realtn.earned)),
    line(
      pay.facebookRestricted ? "Real Tennessee Facebook bonus (restricted)" : "Real Tennessee Facebook bonus",
      money(pay.properties.facebook.earned),
    ),
    line("Total", money(pay.closedTotal)),
  ]);
}

function renderProjectedBreakdown(pay) {
  const breakdown = projectedPayBreakdown(pay);
  if (!breakdown) return null;
  const table = el("table", { class: "breakdown-table" }, [
    el("caption", { class: "sr-only", text: "Where the projected total comes from" }),
    el("thead", {}, [
      el("tr", {}, [
        el("th", { scope: "col", text: "Property" }),
        el("th", { scope: "col", text: "Views so far" }),
        el("th", { scope: "col", text: "Projected month-end" }),
        el("th", { scope: "col", text: "Tier reached" }),
        el("th", { scope: "col", text: "How the bonus is calculated" }),
        el("th", { scope: "col", text: "Earned so far" }),
        el("th", { scope: "col", text: "Projected bonus" }),
      ]),
    ]),
    el("tbody", {}, breakdown.rows.map((row) => breakdownRow(row))),
    el("tfoot", {}, [
      footRow("Base", money(breakdown.base)),
      footRow("Bonuses total", money(breakdown.bonuses)),
      footRow("Projected total", money(breakdown.total)),
    ]),
  ]);
  return el("section", { class: "breakdown-card", "aria-label": "Where the projected total comes from" }, [
    el("p", { class: "eyebrow", text: "Projected total" }),
    el("h2", { text: "Where the projected total comes from" }),
    el("div", { class: "breakdown-scroll" }, [table]),
    el("div", { class: "breakdown-cards" }, [
      ...breakdown.rows.map((row) => breakdownCard(row)),
      el("article", { class: "breakdown-foot-card" }, [
        footLine("Base", money(breakdown.base)),
        footLine("Bonuses total", money(breakdown.bonuses)),
        footLine("Projected total", money(breakdown.total)),
      ]),
    ]),
  ]);
}

function breakdownRow(row) {
  return el("tr", { class: row.key }, [
    el("th", { scope: "row" }, [
      el("span", { class: "breakdown-name", text: row.name }),
      row.sourceNote ? el("span", { class: "breakdown-source", text: row.key === "facebook" ? row.sourceNote : "Umami estimate; payout uses GA4" }) : null,
    ]),
    el("td", { text: formatInt(row.views) }),
    el("td", {}, [
      el("span", { class: "breakdown-projected", text: formatInt(row.projectedViews) }),
      row.projectionNote ? el("span", { class: "breakdown-method", text: row.projectionNote }) : null,
    ]),
    el("td", { text: row.tier }),
    el("td", { class: "breakdown-formula", text: row.formula }),
    el("td", { text: money(row.earned) }),
    el("td", { text: row.restricted ? "$0 (restricted)" : money(row.projected) }),
  ]);
}

function breakdownCard(row) {
  return el("article", { class: `breakdown-row-card ${row.key}` }, [
    el("h3", { text: row.name }),
    row.sourceNote ? el("p", { class: "breakdown-source", text: row.key === "facebook" ? row.sourceNote : "Umami estimate; payout uses GA4" }) : null,
    el("dl", {}, [
      breakdownFact("Views so far", formatInt(row.views)),
      breakdownFact("Projected month-end", formatInt(row.projectedViews)),
      breakdownFact("Tier reached", row.tier),
      breakdownFact("How the bonus is calculated", row.formula),
      breakdownFact("Earned so far", money(row.earned)),
      breakdownFact("Projected bonus", row.restricted ? "$0 (restricted)" : money(row.projected)),
    ]),
    row.projectionNote ? el("p", { class: "breakdown-method", text: row.projectionNote }) : null,
  ]);
}

function breakdownFact(label, value) {
  return el("div", { class: "breakdown-fact" }, [
    el("dt", { text: label }),
    el("dd", { text: value }),
  ]);
}

function footRow(label, value) {
  return el("tr", {}, [
    el("th", { scope: "row", colspan: "6", text: label }),
    el("td", { text: value }),
  ]);
}

function footLine(label, value) {
  return el("p", { class: "breakdown-foot-line" }, [
    el("span", { text: label }),
    el("span", { text: value }),
  ]);
}

function renderTotals(pay) {
  return el("section", { class: "totals", "aria-label": "Pay totals" }, [
    el("article", { class: "total-card" }, [
      el("p", { class: "eyebrow", text: "So far" }),
      el("h2", { text: "Total so far" }),
      el("p", { class: "money", text: money(pay.totalSoFar) }),
      el("p", { class: "note", text: `${money(pay.base.dueSoFar)} base due + ${money(pay.bonusesSoFar)} bonuses earned.` }),
    ]),
    el("article", { class: "total-card" }, [
      el("p", { class: "eyebrow", text: "Pace" }),
      el("h2", { text: "Projected total" }),
      el("p", { class: "money", text: money(pay.projectedTotal) }),
      el("p", { class: "note", text: `$1,300 base + ${money(pay.bonusesProjected)} projected bonuses. The breakdown above shows each property.` }),
    ]),
  ]);
}

function renderBase(pay) {
  return el("article", { class: "base-card" }, [
    el("p", { class: "eyebrow", text: "Base pay" }),
    el("h2", { text: "$1,300 a month" }),
    el("p", { class: "kicker-line", text: "Paid $650 on the 15th and $650 on the 30th. In February the second payment is on the last day of the month." }),
    el("ul", { class: "pay-list" }, pay.base.payments.map((payment) => el("li", {}, [
      el("span", { text: `${payment.label} · ${ordinal(payment.day)} · ${money(payment.amount)}` }),
      el("span", { class: payment.due ? "due" : "upcoming", text: payment.due ? "Due" : "Upcoming" }),
    ]))),
    el("p", { class: "note", text: `${money(pay.base.dueSoFar)} of base pay is due as of ${pay.context.isCurrent ? "today" : "month end"}.` }),
  ]);
}

function renderRestrict(pay) {
  const input = el("input", {
    id: "facebook-restricted",
    type: "checkbox",
  });
  input.checked = Boolean(state.settings?.facebookRestricted);
  input.disabled = state.saving;
  input.addEventListener("change", () => saveRestriction(input.checked));
  return el("article", { class: "restrict-card" }, [
    el("p", { class: "eyebrow", text: "Restriction" }),
    el("h2", { text: "Real Tennessee Facebook" }),
    el("label", { for: "facebook-restricted" }, [
      input,
      el("span", { text: "Page was restricted this month" }),
    ]),
    el("p", { class: "note", text: "When this is on, the Facebook bonus is $0 for this month. The setting is saved for this month and stays across devices." }),
    state.settingsError ? el("p", { class: "banner warn", text: state.settingsError }) : null,
    pay.facebookRestricted ? el("p", { class: "banner warn", text: "Restriction is on, so the Facebook bonus is $0." }) : null,
  ]);
}

function syncWhatIf(pay) {
  if (state.whatIf && state.whatIfMonth === pay.month) return;
  state.whatIf = whatIfDefaults(pay);
  state.whatIfMonth = pay.month;
}

function currentWhatIf(pay) {
  return whatIfRevenue({
    nashvilleViews: state.whatIf.nashville,
    realtnViews: state.whatIf.realtn,
    facebookViews: state.whatIf.facebook,
    facebookRestricted: Boolean(state.settings?.facebookRestricted),
    rates: state.rates,
  });
}

function projectedWhatIf(pay) {
  const defaults = whatIfDefaults(pay);
  return whatIfRevenue({
    nashvilleViews: defaults.nashville,
    realtnViews: defaults.realtn,
    facebookViews: defaults.facebook,
    facebookRestricted: Boolean(state.settings?.facebookRestricted),
    rates: state.rates,
  });
}

function renderWhatIf(pay) {
  const defaults = whatIfDefaults(pay);
  const modeled = currentWhatIf(pay);
  const reset = el("button", { class: "whatif-reset", type: "button", text: "Reset to projection" });
  reset.addEventListener("click", () => {
    state.whatIf = { ...defaults };
    state.whatIfMonth = pay.month;
    renderPage();
  });
  const card = el("article", { class: "whatif-card" }, [
    el("div", { class: "whatif-head" }, [
      el("div", {}, [
        el("p", { class: "eyebrow", text: "What if" }),
        el("h2", { text: "Model this month’s pay" }),
        el("p", { class: "kicker-line", text: pay.context.isCurrent
          ? "Sliders start at the projected month-end views. Drag or type a number to see estimated revenue, Rojesh’s pay, and what you keep."
          : "This month is closed, so sliders start at the actual views. Drag or type a number to see estimated revenue, Rojesh’s pay, and what you keep." }),
      ]),
      reset,
    ]),
    whatIfRow("nashville", NASHVILLE_GOAL, state.whatIf.nashville, modeled.properties.nashville),
    whatIfRow("realtn", REALTN_GOAL, state.whatIf.realtn, modeled.properties.realtn),
    whatIfRow("facebook", FACEBOOK_GOAL, state.whatIf.facebook, modeled.properties.facebook),
    renderRatesRow(),
    renderWhatIfSummary(pay, modeled),
  ]);
  bindWhatIf(card, pay);
  bindRates(card, pay);
  return card;
}

function renderRatesRow() {
  const rates = normalizeRates(state.rates);
  const reset = el("button", {
    class: "whatif-reset-rates",
    type: "button",
    text: "Reset rates",
  });
  if (ratesAreDefault(rates)) reset.disabled = true;
  return el("div", { class: "whatif-rates" }, [
    el("div", { class: "whatif-rates-head" }, [
      el("p", { class: "eyebrow", text: "Rates" }),
      reset,
    ]),
    el("div", { class: "whatif-rates-grid" }, [
      rateField("nashville", "Nashville To Do blog", rates.nashville, "$ per 1,000 pageviews"),
      rateField("realtn", "Real Tennessee blog", rates.realtn, "$ per 1,000 pageviews"),
      rateField("facebook", "Real Tennessee Facebook", rates.facebook, "$ per 1M views"),
      rateField("otherIncome", "Other monthly income", rates.otherIncome, "Nashville To Do Facebook, Real North Carolina, Stay22, sponsorships"),
    ]),
    el("p", { class: "note", text: "Rates stay the same across months. Other income is anything that is not on the sliders." }),
    state.ratesError ? el("p", { class: "banner warn", id: "whatif-rates-error", text: state.ratesError }) : null,
  ]);
}

function rateField(key, label, value, unit) {
  const id = `whatif-rate-${key}`;
  return el("div", { class: "whatif-rate" }, [
    el("label", { for: id, text: label }),
    el("input", {
      id,
      type: "number",
      min: "0",
      step: key === "facebook" || key === "otherIncome" ? "0.01" : "0.01",
      inputmode: "decimal",
      value: formatRateInput(value),
      "data-rate": key,
    }),
    el("p", { class: "whatif-rate-unit", text: unit }),
  ]);
}

function formatRateInput(value) {
  const parsed = parseRate(value);
  if (parsed == null) return "0";
  return String(parsed);
}

function renderWhatIfSummary(pay, modeled) {
  const comparison = compareWhatIf(modeled, projectedWhatIf(pay));
  return el("div", { class: "whatif-summary", "aria-live": "polite" }, [
    el("p", { class: "eyebrow", text: "If these views land" }),
    el("div", { class: "whatif-split-stats" }, [
      summaryStat("Estimated business revenue", money(modeled.revenue), "whatif-revenue"),
      summaryStat("You’d owe Rojesh", money(modeled.total), "whatif-total"),
      summaryStat("You keep", money(modeled.keep), "whatif-keep"),
      summaryStat("Rojesh’s share", shareLabel(modeled.share), "whatif-share"),
    ]),
    splitBar(modeled),
    el("p", { class: "note", id: "whatif-total-note", text: whatIfTotalNote(modeled) }),
    el("p", { class: "note", id: "whatif-compare", text: comparisonLine(comparison) }),
    modeled.facebookRestricted
      ? el("p", { class: "banner warn", id: "whatif-restrict-note", text: "Restriction is on, so the Facebook bonus stays $0 in this model. Facebook views still count toward estimated revenue." })
      : el("p", { class: "note", id: "whatif-restrict-note", text: "Turn on the Real Tennessee Facebook restriction above to model a $0 Facebook bonus." }),
    el("p", { class: "note", id: "whatif-estimate-note", text: "Estimate based on your rates. Blog views use Umami; final payout uses GA4. Before taxes and other costs." }),
  ]);
}

function summaryStat(label, value, id) {
  return el("div", { class: "whatif-stat" }, [
    el("p", { class: "stat-label", text: label }),
    el("strong", { id, text: value }),
  ]);
}

function splitBar(modeled) {
  const widths = splitWidths(modeled);
  return el("div", { class: "whatif-split", id: "whatif-split" }, [
    el("div", {
      class: "whatif-split-track",
      role: "img",
      "aria-label": splitAria(modeled, widths),
    }, [
      el("span", { class: "whatif-split-rojesh", id: "whatif-split-rojesh", style: `width:${widths.rojesh}%` }),
      el("span", { class: "whatif-split-you", id: "whatif-split-you", style: `width:${widths.you}%` }),
    ]),
    el("div", { class: "whatif-split-legend" }, [
      el("span", { text: `Rojesh ${money(modeled.total)}` }),
      el("span", { text: `You ${money(modeled.keep)}` }),
    ]),
  ]);
}

function splitWidths(modeled) {
  const revenue = Number(modeled.revenue) || 0;
  const rojesh = Math.max(0, Number(modeled.total) || 0);
  if (!(revenue > 0)) {
    return { rojesh: rojesh > 0 ? 100 : 0, you: 0 };
  }
  const rojeshPct = Math.min(100, Math.max(0, (rojesh / revenue) * 100));
  return { rojesh: rojeshPct, you: Math.max(0, 100 - rojeshPct) };
}

function splitAria(modeled, widths) {
  if (!(Number(modeled.revenue) > 0)) {
    return `Split of estimated revenue: no revenue to divide. Rojesh ${money(modeled.total)}.`;
  }
  return `Split of estimated revenue: Rojesh ${Math.round(widths.rojesh)} percent, you ${Math.round(widths.you)} percent.`;
}

function shareLabel(share) {
  if (share == null || !Number.isFinite(share)) return "—";
  return `${Math.round(share * 1000) / 10}%`;
}

function whatIfRow(key, goal, views, modeled) {
  const spec = WHAT_IF_SLIDERS[key];
  const max = whatIfSliderMax(key, Math.max(views, goal.stretch.views));
  const sliderId = `whatif-${key}`;
  const numberId = `whatif-${key}-number`;
  const slider = el("input", {
    id: sliderId,
    type: "range",
    min: String(spec.min),
    max: String(max),
    step: String(spec.step),
    value: String(views),
    "aria-valuemin": String(spec.min),
    "aria-valuemax": String(max),
    "aria-valuenow": String(views),
    "aria-valuetext": `${formatInt(views)} ${goal.unit}`,
  });
  const number = el("input", {
    id: numberId,
    type: "number",
    min: "0",
    step: "1",
    inputmode: "numeric",
    value: String(views),
    "aria-label": `${goal.name} ${goal.unit}`,
  });
  return el("div", { class: `whatif-row ${key}`, "data-whatif": key }, [
    el("div", { class: "whatif-row-head" }, [
      el("label", { for: sliderId, text: goal.name }),
      el("span", { class: "whatif-value", "data-whatif-value": key, text: `${formatInt(views)} ${goal.unit}` }),
    ]),
    el("div", { class: "whatif-controls" }, [
      el("div", { class: "whatif-slider" }, [slider, whatIfScale(goal, max)]),
      number,
    ]),
    el("p", { class: "whatif-legend", text: `Target ${formatInt(goal.tier1.views)} · Stretch ${formatInt(goal.stretch.views)}` }),
    el("p", { class: "whatif-result", "data-whatif-result": key, text: whatIfResultLine(modeled) }),
  ]);
}

function whatIfScale(goal, max) {
  const targetPct = max > 0 ? (goal.tier1.views / max) * 100 : 0;
  const stretchPct = max > 0 ? (goal.stretch.views / max) * 100 : 0;
  return el("div", { class: "whatif-scale", "aria-hidden": "true" }, [
    el("span", { class: "whatif-tick target", style: `left:${targetPct}%`, title: "Target" }),
    el("span", { class: "whatif-tick stretch", style: `left:${stretchPct}%`, title: "Stretch" }),
  ]);
}

function whatIfResultLine(modeled) {
  return `${modeled.tier} · Est. revenue ${money(modeled.revenue)} · Rojesh bonus ${money(modeled.earned)}`;
}

function whatIfTotalNote(modeled) {
  return `You’d owe Rojesh ${money(modeled.total)}: $1,300 base + ${money(modeled.bonuses)} bonuses.`;
}

function comparisonLine(delta) {
  if (delta.revenue === 0 && delta.rojesh === 0 && delta.keep === 0) {
    return "vs. projection: same revenue, Rojesh pay, and what you keep.";
  }
  return `vs. projection: revenue ${signedMoney(delta.revenue)}, Rojesh ${signedMoney(delta.rojesh)}, you ${signedMoney(delta.keep)}.`;
}

function signedMoney(value) {
  const amount = Number(value) || 0;
  const formatted = money(Math.abs(amount));
  if (amount > 0) return `+${formatted}`;
  if (amount < 0) return `-${formatted}`;
  return formatted;
}

function bindWhatIf(card, pay) {
  for (const key of ["nashville", "realtn", "facebook"]) {
    const slider = card.querySelector(`#whatif-${key}`);
    const number = card.querySelector(`#whatif-${key}-number`);
    const apply = (raw, source) => {
      const views = clampViews(raw);
      state.whatIf = { ...state.whatIf, [key]: views };
      state.whatIfMonth = pay.month;
      const max = whatIfSliderMax(key, Math.max(views, (key === "nashville" ? NASHVILLE_GOAL : key === "realtn" ? REALTN_GOAL : FACEBOOK_GOAL).stretch.views));
      if (Number(slider.max) !== max) slider.max = String(max);
      if (source !== "slider") slider.value = String(views);
      if (source !== "number") number.value = String(views);
      slider.setAttribute("aria-valuenow", String(views));
      slider.setAttribute("aria-valuemax", String(max));
      const goal = key === "nashville" ? NASHVILLE_GOAL : key === "realtn" ? REALTN_GOAL : FACEBOOK_GOAL;
      slider.setAttribute("aria-valuetext", `${formatInt(views)} ${goal.unit}`);
      refreshWhatIfScale(card, key, goal, max);
      updateWhatIfView(card, pay);
    };
    slider.addEventListener("input", () => apply(slider.value, "slider"));
    number.addEventListener("input", () => {
      if (number.value === "") return;
      apply(number.value, "number");
    });
    number.addEventListener("change", () => apply(number.value === "" ? 0 : number.value, "number"));
  }
}

function refreshWhatIfScale(card, key, goal, max) {
  const row = card.querySelector(`[data-whatif="${key}"]`);
  const target = row?.querySelector(".whatif-tick.target");
  const stretch = row?.querySelector(".whatif-tick.stretch");
  if (target) target.style.left = `${max > 0 ? (goal.tier1.views / max) * 100 : 0}%`;
  if (stretch) stretch.style.left = `${max > 0 ? (goal.stretch.views / max) * 100 : 0}%`;
}

function updateWhatIfView(card, pay) {
  const modeled = currentWhatIf(pay);
  const comparison = compareWhatIf(modeled, projectedWhatIf(pay));
  for (const key of ["nashville", "realtn", "facebook"]) {
    const goal = key === "nashville" ? NASHVILLE_GOAL : key === "realtn" ? REALTN_GOAL : FACEBOOK_GOAL;
    const valueNode = card.querySelector(`[data-whatif-value="${key}"]`);
    const resultNode = card.querySelector(`[data-whatif-result="${key}"]`);
    if (valueNode) valueNode.textContent = `${formatInt(state.whatIf[key])} ${goal.unit}`;
    if (resultNode) resultNode.textContent = whatIfResultLine(modeled.properties[key]);
  }
  setText(card, "#whatif-revenue", money(modeled.revenue));
  setText(card, "#whatif-total", money(modeled.total));
  setText(card, "#whatif-keep", money(modeled.keep));
  setText(card, "#whatif-share", shareLabel(modeled.share));
  setText(card, "#whatif-total-note", whatIfTotalNote(modeled));
  setText(card, "#whatif-compare", comparisonLine(comparison));
  const widths = splitWidths(modeled);
  const rojeshBar = card.querySelector("#whatif-split-rojesh");
  const youBar = card.querySelector("#whatif-split-you");
  const track = card.querySelector(".whatif-split-track");
  if (rojeshBar) rojeshBar.style.width = `${widths.rojesh}%`;
  if (youBar) youBar.style.width = `${widths.you}%`;
  if (track) track.setAttribute("aria-label", splitAria(modeled, widths));
  const legend = card.querySelector(".whatif-split-legend");
  if (legend) {
    legend.replaceChildren(
      el("span", { text: `Rojesh ${money(modeled.total)}` }),
      el("span", { text: `You ${money(modeled.keep)}` }),
    );
  }
  const resetRates = card.querySelector(".whatif-reset-rates");
  if (resetRates) resetRates.disabled = ratesAreDefault(state.rates);
}

function setText(card, selector, value) {
  const node = card.querySelector(selector);
  if (node) node.textContent = value;
}

function bindRates(card, pay) {
  const reset = card.querySelector(".whatif-reset-rates");
  if (reset) {
    reset.addEventListener("click", () => {
      state.rates = { ...DEFAULT_RATES };
      for (const key of ["nashville", "realtn", "facebook", "otherIncome"]) {
        const input = card.querySelector(`[data-rate="${key}"]`);
        if (input) input.value = formatRateInput(state.rates[key]);
      }
      updateWhatIfView(card, pay);
      saveRates();
    });
  }
  for (const key of ["nashville", "realtn", "facebook", "otherIncome"]) {
    const input = card.querySelector(`[data-rate="${key}"]`);
    if (!input) continue;
    const apply = () => {
      const parsed = parseRate(input.value);
      if (parsed == null) return;
      state.rates = { ...normalizeRates(state.rates), [key]: parsed };
      updateWhatIfView(card, pay);
      queueSaveRates();
    };
    input.addEventListener("input", apply);
    input.addEventListener("change", () => {
      if (parseRate(input.value) == null) input.value = formatRateInput(state.rates[key]);
      else apply();
      saveRates();
    });
  }
}

function queueSaveRates() {
  window.clearTimeout(state.ratesTimer);
  state.ratesTimer = window.setTimeout(() => saveRates(), 450);
}

async function saveRates() {
  window.clearTimeout(state.ratesTimer);
  const rates = normalizeRates(state.rates);
  state.rates = rates;
  if (state.sample) {
    state.ratesError = "";
    return;
  }
  state.savingRates = true;
  try {
    const response = await fetch("/create/api/pay-rates", {
      method: "PUT",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(rates),
    });
    const type = response.headers.get("content-type") || "";
    if (response.status === 401 || type.includes("text/html")) {
      renderAuth();
      return;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      state.ratesError = payload.error || "Rates could not be saved. The values on this page are still in use.";
      refreshRatesError();
      return;
    }
    state.rates = normalizeRates(payload);
    state.ratesError = "";
    refreshRatesError();
  } catch {
    state.ratesError = "Rates could not be saved. The values on this page are still in use.";
    refreshRatesError();
  } finally {
    state.savingRates = false;
  }
}

function refreshRatesError() {
  const card = app.querySelector(".whatif-card");
  if (!card) return;
  const existing = card.querySelector("#whatif-rates-error");
  if (!state.ratesError) {
    existing?.remove();
    return;
  }
  if (existing) {
    existing.textContent = state.ratesError;
    return;
  }
  const rates = card.querySelector(".whatif-rates");
  if (rates) rates.append(el("p", { class: "banner warn", id: "whatif-rates-error", text: state.ratesError }));
}

function renderProperty(property, goal, site, blogs) {
  const missing = state.umami?.status !== "ready" || !site?.available;
  const views = missing ? null : property.views;
  return el("article", { class: `property-card ${goal.key}` }, [
    el("p", { class: "eyebrow", text: "Blog · Umami estimate" }),
    el("h2", { text: goal.name }),
    el("p", { class: "kicker-line", text: `Umami estimate; final payout uses GA4 (property ${goal.ga4Property}).` }),
    missing
      ? el("p", { class: "banner warn", text: blogMissingNote() })
      : el("p", { class: "money", text: formatInt(views) }),
    missing ? null : el("p", { class: "source-note", text: `${goal.unit} this month` }),
    missing ? null : stats(property, goal),
    missing ? null : blogProjectionNote(property),
    missing ? null : el("p", { class: "note", text: nextLine(property, goal) }),
  ]);
}

function blogProjectionNote(property) {
  const note = property?.projection?.note;
  if (!note) return null;
  return el("p", { class: "source-note projection-note" }, [
    el("strong", { text: `${property.projection.label || "Early-month blend"}. ` }),
    note,
  ]);
}

function renderFacebookProperty(property, facebook) {
  const missing = !facebook;
  return el("article", { class: "property-card facebook" }, [
    el("p", { class: "eyebrow", text: "Facebook · Meta CSV" }),
    el("h2", { text: FACEBOOK_GOAL.name }),
    el("p", { class: "kicker-line", text: "Lifetime views of posts published in this month, from the Meta Business Suite CSV export. That file is usually pulled about a week after month end." }),
    missing
      ? el("p", { class: "banner warn", text: facebookMissingNote() })
      : el("p", { class: "money", text: formatInt(property.views) }),
    missing ? null : el("p", { class: "source-note", text: "views this month" }),
    facebook ? el("p", { class: "source-note", text: `Last updated ${facebookStamp(facebook)}` }) : null,
    el("p", { class: "source-note" }, [
      el("a", { href: `/create/facebook-uploads/?month=${encodeURIComponent(state.month)}` }, ["Upload or fix Facebook data"]),
    ]),
    missing ? null : stats(property, FACEBOOK_GOAL),
    missing ? null : facebookProjectionNote(facebook),
    missing ? null : el("p", { class: "note", text: property.restricted ? "Restriction is on, so this bonus stays $0." : nextLine(property, FACEBOOK_GOAL) }),
  ]);
}

function facebookProjectionNote(facebook) {
  const label = facebook?.summary?.projectionLabel || "Early-month blend";
  const note = facebook?.summary?.projectionNote
    || "Early-month estimate: blends your usual 13M month with the pace of posts that are at least 2 days old. It leans on actual pace as the month fills in.";
  return el("p", { class: "source-note projection-note" }, [
    el("strong", { text: `${label}. ` }),
    note,
  ]);
}

function stats(property, goal) {
  return el("div", { class: "stat-row" }, [
    stat("Earned so far", money(property.earned)),
    stat("On track for", money(property.projected)),
    stat("Projected views", formatInt(property.projectedViews)),
  ]);
}

function nextLine(property, goal) {
  if (!property.next) return "No further tier.";
  const needed = formatInt(property.next.viewsNeeded);
  if (property.next.kind === "tier1") {
    return `${needed} ${goal.unit} left to reach the ${formatInt(goal.tier1.views)} target (${money(goal.tier1.bonus)}).`;
  }
  if (property.next.kind === "stretch") {
    return `Target reached. ${needed} ${goal.unit} left to reach stretch at ${formatInt(goal.stretch.views)} (${money(goal.stretch.bonus)}, replacing the target bonus).`;
  }
  return `Stretch reached. ${needed} ${goal.unit} left to the next full increment (+${money(goal.overage.bonus)}).`;
}

function blogMissingNote() {
  if (state.umami?.status === "missing-key") return "Umami isn’t connected yet, so blog views cannot be estimated.";
  if (state.umami?.status === "error") return state.umami.message || "Blog stats didn’t load.";
  return "Blog stats aren’t available for this month.";
}

function facebookMissingNote() {
  if (state.facebook?.status === "missing") {
    return `No Facebook data for ${longMonth(state.month)} yet. Upload a Meta CSV when you have it.`;
  }
  if (state.facebook?.status === "error") return state.facebook.message || "The Facebook snapshot could not be read.";
  return "Facebook views aren’t available for this month.";
}

function renderFacebookBanner() {
  const facebook = state.facebook;
  const ready = facebook?.status === "ready";
  const missing = facebook?.status === "missing";
  const stamp = ready
    ? `Facebook last updated: ${facebookStamp(facebook.data)} (manual upload)`
    : missing
      ? `Facebook: no data for ${longMonth(state.month)} yet`
      : state.sample
        ? "Facebook sample snapshot"
        : "Facebook snapshot could not be read";
  const banner = el("div", {
    class: `fb-banner${ready ? "" : " missing"}`,
    role: "status",
  }, [
    el("div", { class: "fb-banner-copy" }, [
      el("strong", { text: stamp }),
      el("p", { class: "fb-banner-help", text: "Drop a Meta Business Suite CSV here, or choose Upload CSV." }),
      el("p", { class: "fb-banner-help" }, [
        el("a", { href: `/create/facebook-uploads/?month=${encodeURIComponent(state.month)}` }, ["Upload or fix Facebook data"]),
      ]),
    ]),
    facebookUploadControls(),
  ]);
  bindFacebookDrop(banner);
  const nodes = [banner];
  if (state.facebookNotice) nodes.push(el("div", { class: "fb-toast", role: "status" }, [state.facebookNotice]));
  if (state.facebookError) nodes.push(el("div", { class: "fb-upload-error", role: "alert" }, [state.facebookError]));
  return el("div", { class: "fb-banner-wrap" }, nodes);
}

function facebookUploadControls() {
  const input = el("input", {
    id: "facebook-csv",
    class: "fb-file",
    type: "file",
    accept: ".csv,text/csv",
    "aria-label": "Upload Facebook CSV",
  });
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    if (file) uploadFacebookCsv(file);
    input.value = "";
  });
  const button = el("button", {
    class: "fb-upload",
    type: "button",
    text: state.facebookUploading ? "Uploading..." : "Upload CSV",
  });
  if (state.facebookUploading || state.sample) button.disabled = true;
  button.addEventListener("click", () => input.click());
  return el("div", { class: "fb-upload-controls" }, [button, input]);
}

function bindFacebookDrop(banner) {
  const stop = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  banner.addEventListener("dragenter", (event) => {
    stop(event);
    banner.classList.add("drop-target");
  });
  banner.addEventListener("dragover", (event) => {
    stop(event);
    banner.classList.add("drop-target");
  });
  banner.addEventListener("dragleave", (event) => {
    stop(event);
    if (!banner.contains(event.relatedTarget)) banner.classList.remove("drop-target");
  });
  banner.addEventListener("drop", (event) => {
    stop(event);
    banner.classList.remove("drop-target");
    const file = event.dataTransfer?.files?.[0];
    if (file) uploadFacebookCsv(file);
  });
}

async function uploadFacebookCsv(file) {
  if (state.facebookUploading || state.sample) return;
  const name = String(file?.name || "").toLowerCase();
  if (!file || (name && !name.endsWith(".csv") && file.type && !/csv|text\/plain/.test(file.type))) {
    state.facebookError = "Choose a Meta Business Suite CSV export.";
    state.facebookNotice = "";
    renderPage();
    return;
  }
  state.facebookUploading = true;
  state.facebookError = "";
  state.facebookNotice = "";
  renderPage();
  try {
    const body = new FormData();
    body.append("file", file, file.name || "facebook.csv");
    const response = await fetch("/create/api/facebook-upload", {
      method: "POST",
      body,
      credentials: "same-origin",
      cache: "no-store",
    });
    const type = response.headers.get("content-type") || "";
    if (response.status === 401 || type.includes("text/html")) {
      renderAuth();
      return;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      state.facebookError = payload.error || "The CSV could not be uploaded.";
      return;
    }
    state.month = payload.month;
    const url = new URL(window.location.href);
    url.searchParams.set("month", state.month);
    history.replaceState(null, "", url);
    state.facebookNotice = `Updated ${longMonth(payload.month)} — ${formatInt(payload.summary.postCount)} posts, ${formatInt(payload.summary.views)} views`;
    await load();
  } catch {
    state.facebookError = "The CSV could not be uploaded. Try again in a moment.";
  } finally {
    state.facebookUploading = false;
    if (state.facebook?.status !== "auth") renderPage();
  }
}

async function saveRestriction(facebookRestricted) {
  if (state.sample) {
    state.settings = { ...state.settings, facebookRestricted };
    renderPage();
    return;
  }
  state.saving = true;
  state.settingsError = "";
  try {
    const response = await fetch("/create/api/pay-settings", {
      method: "PUT",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ month: state.month, facebookRestricted }),
    });
    const type = response.headers.get("content-type") || "";
    if (response.status === 401 || type.includes("text/html")) {
      renderAuth();
      return;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      state.settingsError = payload.error || "The restriction setting could not be saved.";
      state.settings = { ...state.settings, facebookRestricted: !facebookRestricted };
      renderPage();
      return;
    }
    state.settings = payload;
    renderPage();
  } catch {
    state.settingsError = "The restriction setting could not be saved.";
    renderPage();
  } finally {
    state.saving = false;
  }
}

function sampleUmami(month) {
  const current = currentMonthKey(new Date());
  const holiday = month === "2027-01";
  return {
    month,
    label: longMonth(month),
    isCurrent: month === current,
    sites: [
      {
        key: "nashville",
        available: true,
        stats: { pageviews: holiday ? SAMPLE.nashville : 158_420 },
        daily: holiday ? SAMPLE.nashvilleDaily : null,
      },
      {
        key: "realtn",
        available: true,
        stats: { pageviews: holiday ? SAMPLE.realtn : 41_860 },
        daily: holiday ? SAMPLE.realtnDaily : null,
      },
    ],
  };
}

function sampleFacebook(month) {
  if (month === "2027-01") {
    return {
      month,
      lastUpdated: "2027-01-02T16:00:00.000Z",
      lastUpdatedDisplay: "Jan 2, 2027 · 10:00 AM CST",
      updatedAt: "2027-01-02T10:00:00-06:00",
      summary: {
        views: SAMPLE.facebook,
        postCount: 2,
        daysCovered: 2,
        daysInMonth: 31,
        projectedViews: 13_000_000,
        projectionMethod: "early-month-blend",
        projectionLabel: "Early-month blend",
        projectionNote: "Early-month estimate: blends your usual 13M month with the pace of posts that are at least 2 days old. It leans on actual pace as the month fills in.",
        blendWeight: 0,
        maturedDays: 0,
      },
      posts: [
        { id: "1", permalink: "https://www.facebook.com/realtennessee/posts/1", publishTime: "2027-01-01T09:00:00-06:00", date: "2027-01-01", views: 180_000 },
        { id: "2", permalink: "https://www.facebook.com/realtennessee/posts/2", publishTime: "2027-01-02T08:00:00-06:00", date: "2027-01-02", views: 90_000 },
      ],
    };
  }
  return {
    month,
    lastUpdated: "2026-12-18T16:53:00.000Z",
    lastUpdatedDisplay: "Dec 18, 2026 · 10:53 AM CST",
    updatedAt: "2026-12-18T16:53:00.000Z",
    summary: {
      views: 15_420_000,
      postCount: 228,
      projectedViews: 15_420_000,
      projectionMethod: "closed",
      projectionLabel: "Closed month",
      projectionNote: "Closed month: projected views equal the actual total.",
    },
  };
}

function facebookStamp(snapshot) {
  if (snapshot?.lastUpdatedDisplay) return snapshot.lastUpdatedDisplay;
  return manualStamp(snapshot?.lastUpdated || snapshot?.updatedAt);
}

function updateFootnote(facebook) {
  const node = document.querySelector("#footnote-copy");
  if (!node) return;
  const when = facebook ? `last updated ${facebookStamp(facebook)}` : "no upload for the selected month yet";
  node.textContent = `Blog numbers are a Umami estimate; final payout uses GA4 (Nashville To Do 317866979, Real Tennessee 550402596). Facebook views are lifetime views of posts published in this month, from the Meta Business Suite CSV (${when}), usually pulled about a week after month end.`;
}

function line(label, value) {
  return el("li", {}, [el("span", { text: label }), el("strong", { text: value })]);
}

function stat(label, value) {
  return el("div", { class: "stat" }, [
    el("p", { class: "stat-label", text: label }),
    el("strong", { text: value }),
  ]);
}

function monthFromLocation() {
  const value = new URLSearchParams(window.location.search).get("month") || "";
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : "";
}

function sampleFromLocation() {
  return new URLSearchParams(window.location.search).get("sample") === "1";
}

function monthOptions(selected) {
  const months = recentMonthKeys(new Date(), 24);
  if (selected && !months.includes(selected)) months.push(selected);
  return months;
}

function longMonth(month) {
  const [year, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, m - 1, 1)));
}

function money(value) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Number(value) || 0);
}

function formatInt(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(Number(value) || 0));
}

function ordinal(day) {
  const n = Number(day);
  const mod = n % 100;
  if (mod >= 11 && mod <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function manualStamp(iso) {
  if (!iso) return "unknown";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).formatToParts(new Date(iso));
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${get("month")} ${get("day")}, ${get("year")} · ${get("hour")}:${get("minute")} ${get("dayPeriod")} ${get("timeZoneName")}`.replace(/\s+/g, " ").trim();
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = String(value);
    else node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}
