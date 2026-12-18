const TIMEZONE = "America/Chicago";
const app = document.querySelector("#app");

const state = {
  month: monthFromLocation(),
  data: null,
  site: "all",
  topN: 10,
  sort: "views",
  query: "",
  category: null,
  simulator: {},
  dirty: false,
  loading: false,
};

const SITE_ORDER = ["nashville", "realtn"];
const SITE_CLASS = { nashville: "nashville", realtn: "realtn" };
const SITE_MARK = { nashville: "N", realtn: "T" };
const NASH_BARS = ["#ff4d3a", "#ff7a45", "#e23d8c", "#ffb020", "#c2410c", "#fb7185", "#f59e0b", "#b91c1c"];
const TN_BARS = ["#0c9a86", "#14b8a6", "#0ea5e9", "#2563eb", "#22c55e", "#0891b2", "#6366f1", "#059669"];

boot();

function boot() {
  renderSkeleton();
  load();
  setInterval(refreshStamp, 30_000);
}

async function load({ preserveSimulator = false } = {}) {
  state.loading = true;
  const refresh = document.querySelector(".refresh");
  if (refresh) refresh.disabled = true;
  const params = new URLSearchParams();
  if (state.month) params.set("month", state.month);
  const query = params.toString();
  try {
    const response = await fetch(`/rojesh/api/dashboard${query ? `?${query}` : ""}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || payload.code === "UNAUTHENTICATED") {
      renderAuth();
      return;
    }
    if (payload.code === "MISSING_UMAMI_KEY") {
      renderSetup();
      return;
    }
    if (!response.ok) {
      renderTrouble(payload.error || "The dashboard could not load live stats.", payload.code);
      return;
    }
    state.data = payload;
    if (!preserveSimulator) {
      state.dirty = false;
      state.simulator = Object.fromEntries(payload.sites.map((site) => [site.key, site.stats.pageviews]));
    }
    if (state.category && !categoryStillExists(state.category, payload)) state.category = null;
    renderDashboard();
  } catch {
    renderTrouble("The dashboard could not reach the server.", "NETWORK");
  } finally {
    state.loading = false;
    const button = document.querySelector(".refresh");
    if (button) button.disabled = false;
  }
}

function renderSkeleton() {
  app.replaceChildren(
    el("div", { class: "summary" }, SITE_ORDER.map(() => el("div", { class: "skeleton" })).concat([
      el("div", { class: "skeleton" }),
      el("div", { class: "skeleton" }),
    ])),
    el("div", { class: "goals" }, [
      el("div", { class: "skeleton" }),
      el("div", { class: "skeleton" }),
    ]),
  );
}

function renderSetup() {
  app.replaceChildren(el("section", { class: "setup" }, [
    el("p", { class: "eyebrow", text: "One secret left" }),
    el("h2", { text: "Umami isn’t connected yet" }),
    el("p", { class: "cheer", text: "The page is ready. It just needs the Umami API key before the live numbers can load." }),
    el("ol", {}, [
      el("li", {}, ["Add a Cloudflare Worker secret named ", el("code", { text: "UMAMI_API_KEY" }), "."]),
      el("li", {}, ["Use the same kind of secret as ", el("code", { text: "ROJESH_PASSWORD" }), "."]),
      el("li", { text: "Refresh this page. Nashville To Do and Real Tennessee will load together." }),
    ]),
    actionButton("Refresh", () => load()),
  ]));
}

function renderAuth() {
  app.replaceChildren(el("section", { class: "trouble" }, [
    el("h2", { text: "Sign in again" }),
    el("p", { text: "This session has expired. Sign in to open the dashboard." }),
    el("a", { class: "retry", href: "/rojesh/monthly-dashboard/" }, ["Sign in"]),
  ]));
}

function renderTrouble(message) {
  const section = el("section", { class: "trouble" }, [
    el("h2", { text: "Stats didn’t load" }),
    el("p", { text: message }),
  ]);
  section.append(actionButton("Try again", () => load({ preserveSimulator: state.dirty })));
  app.replaceChildren(section);
}

function renderDashboard() {
  const data = state.data;
  document.title = `${data.label} · Monthly dashboard`;
  app.replaceChildren(
    renderWarnings(data),
    renderSummary(data),
    renderGoals(data),
    renderSimulator(data),
    renderCategoryPanel(data),
    renderPostPanel(data),
  );
  const month = app.querySelector("#month");
  if (month) month.value = data.month;
  requestAnimationFrame(() => {
    for (const fill of app.querySelectorAll(".fill, .bar i, .mini i")) {
      const target = fill.dataset.width || "0%";
      fill.style.width = target;
    }
  });
}

function renderWarnings(data) {
  if (!data.warnings?.length) return el("div");
  return el("div", { class: "banner warn" }, data.warnings.map((item) => item.message).join(" "));
}

function renderSummary(data) {
  const summary = data.summary;
  const breakdown = data.sites
    .filter((site) => site.available)
    .map((site) => `${shortName(site)} ${signedMoney(site.bonus.earned)}`)
    .join(" · ");
  return el("section", { class: "summary", "aria-label": "Month summary" }, [
    tile("Blog pageviews", formatInt(summary.pageviews), `${formatInt(summary.visitors)} unique visitors · ${data.label}`),
    moneyTile("Earned bonus", signedMoney(summary.earnedBonus), breakdown || "Neither blog has reached tier 1"),
    moneyTile(
      "Projected bonus",
      signedMoney(summary.projectedBonus),
      data.isCurrent ? "If today’s pace holds through month-end" : "Closed month — same as the earned bonus",
    ),
    controlsTile(data),
  ]);
}

function tile(label, value, note, extraClass = "") {
  return el("article", { class: `tile ${extraClass}`.trim() }, [
    el("p", { class: "tile-label", text: label }),
    el("p", { class: "tile-value", text: value }),
    el("p", { class: "tile-note", text: note }),
  ]);
}

function moneyTile(label, value, note) {
  return tile(label, value, note, "money");
}

function controlsTile(data) {
  const select = el("select", { id: "month", "aria-label": "Month" });
  for (const month of monthOptions(data.month)) {
    select.append(el("option", { value: month, text: longMonth(month) }));
  }
  select.value = data.month;
  select.addEventListener("change", () => {
    state.month = select.value;
    const url = new URL(window.location.href);
    url.searchParams.set("month", state.month);
    history.replaceState(null, "", url);
    state.category = null;
    load();
  });

  const refresh = el("button", { class: "refresh", type: "button", text: "Refresh" });
  refresh.addEventListener("click", () => load({ preserveSimulator: true }));

  const through = data.isCurrent
    ? `Activity through ${clock(data.dataThrough)}`
    : "Full closed month";

  return el("article", { class: "tile controls" }, [
    el("label", { class: "control-label", for: "month", text: "Month" }),
    el("div", { class: "control-row" }, [select, refresh]),
    el("p", { class: "stamp", id: "updated", text: updatedLabel(data.generatedAt) }),
    el("p", { class: "stamp", text: through }),
  ]);
}

function renderGoals(data) {
  return el("section", { class: "goals", "aria-label": "Goal progress" }, data.sites.map((site) => goalCard(site, data)));
}

function goalCard(site, data) {
  const goal = site.goal;
  const views = site.stats.pageviews;
  const status = paceStatus(site, data);
  const scale = scaleMax(site);
  const tierPct = (goal.tier1.views / scale) * 100;
  const stretchPct = (goal.stretch.views / scale) * 100;
  const fillPct = Math.min(100, (views / scale) * 100);
  const pacePct = data.isCurrent ? data.monthProgress * stretchPct : null;
  const goldAt = fillPct > stretchPct ? `${(stretchPct / Math.max(fillPct, 0.01)) * 100}%` : "100%";

  const track = el("div", { class: "track" }, [
    el("div", { class: "fill", "data-width": `${fillPct}%`, style: `--gold-at:${goldAt}` }),
    el("span", { class: "tick", style: `left:${tierPct}%`, title: markerLabel(goal.tier1) }),
    el("span", { class: "tick stretch", style: `left:${stretchPct}%`, title: markerLabel(goal.stretch) }),
  ]);
  if (pacePct != null) {
    track.append(el("span", {
      class: "pace",
      style: `left:${pacePct}%`,
      title: `Today is ${Math.round(data.monthProgress * 100)}% through ${data.label}`,
    }));
  }

  const card = el("article", {
    class: `goal ${SITE_CLASS[site.key] || ""} ${status.tone === "hot" ? "stretch-hit" : ""}`.trim(),
  }, [
    el("div", { class: "goal-head" }, [
      el("div", { class: "mark" }, [
        el("span", { class: "badge", text: SITE_MARK[site.key] || site.name.slice(0, 1) }),
        el("div", {}, [
          el("h2", { text: site.name }),
          el("p", { text: hostName(site.url) }),
        ]),
      ]),
      el("span", { class: `pill ${status.tone}`, text: status.label }),
    ]),
    el("p", { class: "figure" }, [
      formatInt(views),
      el("span", { text: "pageviews this month" }),
    ]),
    el("div", { class: "stat-grid" }, [
      stat("Unique visitors", formatInt(site.stats.visitors)),
      stat("Daily average", formatInt(site.dailyAverage)),
      stat("Projected month-end", formatInt(site.projectedPageviews)),
    ]),
    el("div", { class: "meter", role: "img", "aria-label": meterLabel(site, data, status) }, [
      track,
      legend(goal, data, pacePct),
    ]),
    el("p", { class: "need", text: needLine(site) }),
    el("p", { class: "fine", text: paceLine(site, data) }),
    chartCard(site, data),
  ]);
  if (!site.available) {
    card.append(el("p", { class: "banner warn", text: `${site.name} didn’t return stats for this month.` }));
  }
  return card;
}

function legend(goal, data, pacePct) {
  const items = [
    el("span", {}, [el("i"), markerLabel(goal.tier1)]),
    el("span", { class: "stretch-key" }, [el("i"), markerLabel(goal.stretch)]),
  ];
  if (pacePct != null) {
    items.push(el("span", { class: "pace-key" }, [
      el("i"),
      `Today · ${Math.round(data.monthProgress * 100)}% of ${data.label.split(" ")[0]}`,
    ]));
  }
  return el("div", { class: "legend" }, items);
}

function chartCard(site, data) {
  const days = site.daily || [];
  const wrap = el("div", { class: "chart-card" });
  const tip = el("div", { class: "tip", hidden: "hidden" });
  wrap.append(tip, dailyChart(days, site, data, tip));
  return wrap;
}

function dailyChart(days, site, data, tip) {
  const width = 640;
  const height = 178;
  const pad = { top: 18, right: 8, bottom: 26, left: 8 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const counted = days.filter((day) => !day.future);
  const max = Math.max(1, ...counted.map((day) => day.pageviews || 0));
  const step = days.length ? plotW / days.length : plotW;
  const color = site.key === "realtn" ? "#0c9a86" : "#ff4d3a";
  const peak = counted.reduce((best, day) => (day.pageviews > (best?.pageviews || 0) ? day : best), null);
  const label = peak
    ? `${site.name} daily pageviews for ${data.label}. Highest day ${formatInt(peak.pageviews)} on ${longDay(peak.date)}.`
    : `${site.name} daily pageviews for ${data.label}.`;

  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img" });
  svg.setAttribute("aria-label", label);
  svg.tabIndex = 0;
  const points = [];
  days.forEach((day, index) => {
    const x = pad.left + index * step;
    const cx = x + step / 2;
    if (!day.future && day.pageviews) {
      const y = pad.top + plotH - (day.pageviews / max) * plotH;
      points.push([cx, y]);
    } else if (!day.future) {
      points.push([cx, pad.top + plotH]);
    }
  });
  if (points.length > 1) {
    const baseline = pad.top + plotH;
    const area = [`M ${points[0][0]} ${baseline}`];
    for (const point of points) area.push(`L ${point[0]} ${point[1]}`);
    area.push(`L ${points[points.length - 1][0]} ${baseline}`, "Z");
    svg.append(svgEl("path", { d: area.join(" "), fill: color, opacity: "0.16" }));
  }

  days.forEach((day, index) => {
    const slotX = pad.left + index * step;
    const barW = Math.max(2, step - 3);
    const x = slotX + (step - barW) / 2;
    if (day.future) {
      svg.append(svgEl("rect", {
        x, y: pad.top + plotH - 3, width: barW, height: 3, rx: 1.5, fill: "rgba(23,26,43,0.1)",
      }));
      return;
    }
    const h = day.pageviews ? Math.max(3, (day.pageviews / max) * plotH) : 0;
    if (h) {
      svg.append(svgEl("rect", {
        class: "chart-bar",
        x,
        y: pad.top + plotH - h,
        width: barW,
        height: h,
        rx: 3,
        fill: color,
      }));
    }
  });

  if (points.length > 1) {
    svg.append(svgEl("path", {
      d: points.map((point, index) => `${index ? "L" : "M"} ${point[0]} ${point[1]}`).join(" "),
      fill: "none",
      stroke: color,
      "stroke-width": "2.25",
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    }));
  }

  for (const dayNumber of axisDays(days)) {
    const index = dayNumber - 1;
    const x = pad.left + index * step + step / 2;
    const text = svgEl("text", {
      x,
      y: height - 6,
      "text-anchor": "middle",
      fill: "#8b93a7",
      "font-size": "11",
      "font-family": "system-ui, sans-serif",
    });
    text.textContent = String(dayNumber);
    svg.append(text);
  }

  let active = -1;
  const show = (index, clientRatio) => {
    const day = days[index];
    if (!day) return;
    active = index;
    tip.hidden = false;
    tip.replaceChildren(
      el("strong", { text: longDay(day.date) }),
      el("span", { text: day.future ? "Later this month" : `${formatInt(day.pageviews)} pageviews` }),
    );
    const ratio = clientRatio == null ? (index + 0.5) / days.length : clientRatio;
    const host = svg.getBoundingClientRect();
    const tipWidth = tip.offsetWidth || 140;
    const center = Math.min(host.width - tipWidth / 2 - 6, Math.max(tipWidth / 2 + 6, ratio * host.width));
    tip.style.left = `${center}px`;
    svg.setAttribute("aria-label", day.future
      ? `${longDay(day.date)}, later this month`
      : `${longDay(day.date)}, ${formatInt(day.pageviews)} pageviews`);
  };
  const hide = () => { tip.hidden = true; };

  svg.addEventListener("pointermove", (event) => {
    const box = svg.getBoundingClientRect();
    if (!box.width || !days.length) return;
    const viewX = ((event.clientX - box.left) / box.width) * width;
    const index = Math.min(days.length - 1, Math.max(0, Math.floor((viewX - pad.left) / step)));
    const ratio = (index + 0.5) / days.length;
    show(index, ratio);
  });
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("focus", () => show(Math.max(active, 0), null));
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = event.key === "ArrowRight" ? active + 1 : active - 1;
    show(Math.min(days.length - 1, Math.max(0, next)), null);
  });
  return svg;
}

function renderSimulator(data) {
  const sands = data.sites.map((site) => simulatorControl(site, data));
  const section = el("section", { class: "simulator" }, [
    el("div", { class: "sim-head" }, [
      el("div", {}, [
        el("p", { class: "eyebrow", text: "What if" }),
        el("h2", { text: "Bonus sandbox" }),
        el("p", { class: "cheer", text: "Drag either blog and see the payout, including every full thousand views past stretch." }),
      ]),
    ]),
    el("div", { class: "sim-grid" }, [
      el("div", { class: "sand" }, sands),
      ticket(data),
    ]),
  ]);
  return section;
}

function simulatorControl(site, data) {
  const goal = site.goal;
  const actual = site.stats.pageviews;
  const current = Number.isFinite(state.simulator[site.key]) ? state.simulator[site.key] : actual;
  const max = sliderMax(site, current);
  const range = el("input", {
    class: `slider ${SITE_CLASS[site.key] || ""}`,
    type: "range",
    min: "0",
    max: String(max),
    step: "1000",
    value: String(Math.min(current, max)),
    "aria-label": `${site.name} pageview target`,
  });
  const number = el("input", {
    type: "number",
    min: "0",
    step: "1000",
    inputmode: "numeric",
    value: String(current),
    "aria-label": `${site.name} pageviews`,
  });

  const apply = (value, fromNumber) => {
    const views = Math.max(0, Math.round(Number(value) || 0));
    state.simulator[site.key] = views;
    state.dirty = true;
    if (fromNumber) {
      const nextMax = sliderMax(site, views);
      range.max = String(nextMax);
      range.value = String(Math.min(views, nextMax));
    } else {
      number.value = String(views);
    }
    paintRange(range);
    replaceTicket(data);
  };
  const paint = () => paintRange(range);
  range.addEventListener("input", () => {
    apply(range.value, false);
    paint();
  });
  number.addEventListener("input", () => {
    apply(number.value, true);
    paint();
  });
  paint();

  const presets = el("div", { class: "presets" }, [
    preset("This month", actual, apply),
    preset("Tier 1", goal.tier1.views, apply),
    preset("Stretch", goal.stretch.views, apply),
    preset("+10k past stretch", goal.stretch.views + 10_000, apply),
  ]);

  return el("div", { class: `blog-sim ${SITE_CLASS[site.key] || ""}` }, [
    el("h3", { text: site.name }),
    range,
    el("div", { class: "sim-controls" }, [
      el("label", { class: "number" }, [number, el("span", { text: "views" })]),
    ]),
    presets,
  ]);
}

function preset(label, views, apply) {
  const button = el("button", { class: "preset", type: "button", text: label });
  button.addEventListener("click", () => apply(views, true));
  return button;
}

function ticket(data) {
  return el("aside", { class: "ticket", id: "ticket", "aria-live": "polite" }, ticketContents(data));
}

function ticketContents(data) {
  const rows = [];
  let total = 0;
  for (const site of data.sites) {
    const views = simulatorViews(site);
    const earned = bonusFor(views, site.goal);
    total += earned;
    rows.push(el("div", {}, [
      el("dt", { text: site.name }),
      el("dd", { text: signedMoney(earned) }),
    ]));
  }
  return [
    el("div", {}, [
      el("p", { class: "eyebrow", text: "Sandbox payout" }),
      el("h3", { text: cheerFor(total, data) }),
      el("dl", { class: "receipt" }, rows),
    ]),
    el("div", { class: "payout" }, [
      el("span", { text: "Combined blog bonus" }),
      el("strong", { text: signedMoney(total) }),
    ]),
  ];
}

function replaceTicket(data) {
  const node = document.querySelector("#ticket");
  if (!node) return;
  node.replaceChildren(...ticketContents(data));
}

function renderCategoryPanel(data) {
  const section = el("section", { class: "panel", id: "categories" }, [
    el("div", { class: "panel-head" }, [
      el("div", {}, [
        el("p", { class: "eyebrow", text: "Topics" }),
        el("h2", { text: "Top categories" }),
        el("p", { class: "cheer", text: "Ranked from this month’s top posts. A post in two categories counts toward both." }),
      ]),
      siteTabs(),
    ]),
    el("div", { id: "cat-body" }),
  ]);
  section.querySelector("#cat-body").replaceWith(categoryBody(data));
  return section;
}

function categoryBody(data) {
  const sites = visibleSites(data);
  const groups = sites.map((site) => {
    const colors = site.key === "realtn" ? TN_BARS : NASH_BARS;
    const categories = site.categories || [];
    const max = Math.max(1, ...categories.map((category) => category.pageviews));
    const rows = categories.length
      ? categories.map((category, index) => categoryButton(site, category, colors[index % colors.length], max))
      : [el("p", { class: "empty", text: "No matched categories in the top posts yet." })];
    return el("div", { class: "cat-group" }, [
      sites.length > 1 ? el("h3", { text: site.name }) : null,
      ...rows,
    ]);
  });
  return el("div", { class: "cat-groups", id: "cat-body" }, groups);
}

function categoryButton(site, category, color, max) {
  const pressed = state.category?.site === site.key && state.category?.slug === category.slug;
  const button = el("button", {
    class: "cat",
    type: "button",
    "aria-pressed": pressed ? "true" : "false",
  }, [
    el("span", { class: "cat-name", text: category.name }),
    el("span", { class: "bar", "aria-hidden": "true" }, [
      el("i", { "data-width": `${(category.pageviews / max) * 100}%`, style: `--bar:${color}` }),
    ]),
    el("span", { class: "cat-meta", text: `${formatInt(category.pageviews)} · ${category.postCount === 1 ? "1 post" : `${formatInt(category.postCount)} posts`} · ${formatShare(category.share)}` }),
  ]);
  button.addEventListener("click", () => {
    state.site = site.key;
    state.category = { site: site.key, slug: category.slug, name: category.name };
    refreshFilters();
    document.querySelector("#posts")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  return button;
}

function renderPostPanel(data) {
  const search = el("input", {
    type: "search",
    placeholder: "Search titles",
    value: state.query,
    "aria-label": "Search posts",
  });
  search.addEventListener("input", () => {
    state.query = search.value;
    replacePosts(data);
  });
  const sort = el("select", { class: "sort", "aria-label": "Sort posts" }, [
    el("option", { value: "views", text: "Most pageviews" }),
    el("option", { value: "share", text: "Highest share" }),
    el("option", { value: "title", text: "Title A–Z" }),
  ]);
  sort.value = state.sort;
  sort.addEventListener("change", () => {
    state.sort = sort.value;
    replacePosts(data);
  });

  return el("section", { class: "panel", id: "posts" }, [
    el("div", { class: "panel-head" }, [
      el("div", {}, [
        el("p", { class: "eyebrow", text: "Stories" }),
        el("h2", { text: "Top blog posts" }),
      ]),
      el("div", { class: "tools" }, [
        siteTabs(),
        topToggle(data),
        el("label", { class: "search" }, [search]),
        sort,
        clearPill(),
      ]),
    ]),
    postList(data),
  ]);
}

function postList(data) {
  const posts = filteredPosts(data);
  if (!posts.length) {
    return el("div", { class: "posts", id: "post-list" }, [
      el("p", { class: "empty", text: emptyPostMessage() }),
    ]);
  }
  const max = Math.max(1, ...posts.map((post) => post.pageviews));
  return el("div", { class: "posts", id: "post-list" }, posts.map((post, index) => postRow(post, index, max)));
}

function postRow(post, index, max) {
  const title = safeUrl(post.url)
    ? el("a", { class: "post-title", href: safeUrl(post.url), target: "_blank", rel: "noopener noreferrer", text: post.title })
    : el("span", { class: "post-title", text: post.title });
  const tags = [
    el("span", { class: `site-tag ${SITE_CLASS[post.site] || ""}`, text: siteName(post.site) }),
    ...post.categories.map((category) => el("span", { class: "tag", text: category.name })),
  ];
  if (!post.matched) tags.push(el("span", { class: "tag", text: "Title from the slug" }));
  return el("article", { class: "post" }, [
    el("span", { class: `rank ${rankClass(index)}`, text: String(index + 1) }),
    el("div", {}, [title, el("div", { class: "tags" }, tags)]),
    el("div", { class: "post-stats" }, [
      el("strong", { text: formatInt(post.pageviews) }),
      el("span", { class: "mini", "aria-hidden": "true" }, [
        el("i", { "data-width": `${(post.pageviews / max) * 100}%`, style: `--bar:${post.site === "realtn" ? "#0c9a86" : "#ff4d3a"}` }),
      ]),
      el("span", { class: "post-meta", text: `${formatShare(post.share)} of site` }),
    ]),
  ]);
}

function siteTabs() {
  const tabs = el("div", { class: "tabs", role: "group", "aria-label": "Site" });
  const options = [["all", "Both sites"], ["nashville", "Nashville To Do"], ["realtn", "Real Tennessee"]];
  for (const [key, label] of options) {
    const button = el("button", { type: "button", text: label, "aria-pressed": state.site === key ? "true" : "false" });
    button.addEventListener("click", () => {
      state.site = key;
      if (state.category && key !== "all" && state.category.site !== key) state.category = null;
      refreshFilters();
    });
    tabs.append(button);
  }
  return tabs;
}

function topToggle(data) {
  const seg = el("div", { class: "seg", role: "group", "aria-label": "How many posts" });
  for (const count of [10, 20]) {
    const button = el("button", {
      type: "button",
      text: `Top ${count}`,
      "aria-pressed": state.topN === count ? "true" : "false",
    });
    button.addEventListener("click", () => {
      state.topN = count;
      refreshFilters();
    });
    seg.append(button);
  }
  seg.dataset.bound = "1";
  return seg;
}

function clearPill() {
  if (!state.category) return el("span", { class: "clear-slot" });
  const button = el("button", {
    class: "text-button clear clear-slot",
    type: "button",
    text: `Clear filter · ${state.category.name}`,
  });
  button.addEventListener("click", () => {
    state.category = null;
    refreshFilters();
  });
  return button;
}

function refreshFilters() {
  const data = state.data;
  if (!data) return;
  const cats = document.querySelector("#cat-body");
  if (cats) cats.replaceWith(categoryBody(data));
  for (const group of document.querySelectorAll(".tabs")) {
    const replacement = siteTabs();
    group.replaceWith(replacement);
  }
  const tools = document.querySelector("#posts .tools");
  if (tools) {
    const oldSeg = tools.querySelector(".seg");
    if (oldSeg) oldSeg.replaceWith(topToggle(data));
    const slot = tools.querySelector(".clear-slot");
    if (slot) slot.replaceWith(clearPill());
  }
  replacePosts(data);
  requestAnimationFrame(() => {
    for (const fill of document.querySelectorAll("#cat-body .bar i, #post-list .mini i")) {
      fill.style.width = fill.dataset.width || "0%";
    }
  });
}

function replacePosts(data) {
  const list = document.querySelector("#post-list");
  if (list) list.replaceWith(postList(data));
  requestAnimationFrame(() => {
    for (const fill of document.querySelectorAll("#post-list .mini i")) {
      fill.style.width = fill.dataset.width || "0%";
    }
  });
}

function filteredPosts(data) {
  const query = state.query.trim().toLowerCase();
  let posts = data.sites.flatMap((site) => (site.posts || []).map((post) => ({ ...post, siteName: site.name })));
  if (state.site !== "all") posts = posts.filter((post) => post.site === state.site);
  if (state.category) {
    posts = posts.filter((post) => post.site === state.category.site && post.categories.some((category) => category.slug === state.category.slug));
  }
  if (query) {
    posts = posts.filter((post) => {
      const haystack = `${post.title} ${post.categories.map((category) => category.name).join(" ")}`.toLowerCase();
      return haystack.includes(query);
    });
  }
  posts.sort((a, b) => {
    if (state.sort === "title") return a.title.localeCompare(b.title);
    if (state.sort === "share") return b.share - a.share || b.pageviews - a.pageviews;
    return b.pageviews - a.pageviews || a.title.localeCompare(b.title);
  });
  return posts.slice(0, state.topN);
}

function visibleSites(data) {
  if (state.site === "all") return data.sites;
  return data.sites.filter((site) => site.key === state.site);
}

function emptyPostMessage() {
  if (state.category) return "None of the top posts are in that category. Clear the filter to see the full list.";
  if (state.query) return "No posts match that search.";
  return "No blog posts were matched for this month yet.";
}

function bonusFor(views, goal) {
  const raw = Number(views);
  const safe = Number.isFinite(raw) ? Math.max(0, raw) : 0;
  const block = goal.overage.views > 0 ? goal.overage.views : 1000;
  if (safe >= goal.stretch.views) {
    const steps = Math.floor((safe - goal.stretch.views) / block);
    return goal.stretch.bonus + steps * goal.overage.bonus;
  }
  if (safe >= goal.tier1.views) return goal.tier1.bonus;
  return 0;
}

function simulatorViews(site) {
  const value = state.simulator[site.key];
  return Number.isFinite(value) ? value : site.stats.pageviews;
}

function paintRange(range) {
  const max = Number(range.max) || 1;
  const value = Number(range.value) || 0;
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  range.style.background = `linear-gradient(90deg, var(--site, #ff4d3a) ${pct}%, #e4e9f2 ${pct}%)`;
}

function sliderMax(site, views) {
  const goal = site.goal;
  const basis = Math.max(goal.stretch.views + 20_000, views, site.projectedPageviews, site.stats.pageviews);
  return Math.ceil(basis / 1000) * 1000;
}

function scaleMax(site) {
  const basis = Math.max(site.stats.pageviews, site.projectedPageviews, site.goal.stretch.views);
  if (basis <= site.goal.stretch.views) return site.goal.stretch.views * 1.12;
  return basis * 1.08;
}

function paceStatus(site, data) {
  const views = site.stats.pageviews;
  const goal = site.goal;
  if (views >= goal.stretch.views) return { label: "Stretch hit", tone: "hot" };
  if (views >= goal.tier1.views) return { label: "Tier 1 hit", tone: "good" };
  if (!data.isCurrent) return { label: "Month closed", tone: "quiet" };
  if (site.projectedPageviews >= goal.stretch.views) return { label: "On stretch pace", tone: "good" };
  if (site.projectedPageviews >= goal.tier1.views) return { label: "On tier 1 pace", tone: "good" };
  return { label: "Behind pace", tone: "warn" };
}

function needLine(site) {
  const next = site.bonus.next;
  if (site.bonus.status === "stretch") {
    const extra = site.bonus.uncappedBonus
      ? `${formatInt(site.bonus.pastStretch)} past stretch · ${signedMoney(site.bonus.uncappedBonus)} uncapped`
      : "Stretch is in. The next thousand views adds more.";
    return `${extra}. ${formatInt(next.viewsNeeded)} views to the next ${signedMoney(next.bonus)}.`;
  }
  const name = next.kind === "stretch" ? "stretch" : "Tier 1";
  return `${formatInt(next.viewsNeeded)} views to ${name} · ${signedMoney(next.bonus)}`;
}

function paceLine(site, data) {
  if (!data.isCurrent) return `${data.label} is closed. Projected bonus matches what was earned.`;
  if (data.early) return "It’s early in the month, so this pace will swing as the days fill in.";
  if (site.bonus.status === "stretch") return "Every new full thousand past stretch keeps adding to the bonus.";
  const line = site.goal.stretch.views * data.monthProgress;
  if (site.stats.pageviews >= line) return "Ahead of a straight-line pace to stretch.";
  return "Behind a straight-line pace to stretch.";
}

function meterLabel(site, data, status) {
  return `${site.name}: ${formatInt(site.stats.pageviews)} pageviews, ${status.label}. Tier 1 is ${markerLabel(site.goal.tier1)}. Stretch is ${markerLabel(site.goal.stretch)}.`;
}

function markerLabel(step) {
  return `${compactViews(step.views)} · ${signedMoney(step.bonus)}`;
}

function cheerFor(total, data) {
  if (total <= 0) return "Still climbing toward the first bonus.";
  const stretchCount = data.sites.filter((site) => simulatorViews(site) >= site.goal.stretch.views).length;
  if (stretchCount === data.sites.length) return "Both blogs are past stretch.";
  if (stretchCount === 1) return "One blog is past stretch.";
  return "Tier 1 is on the board.";
}

function categoryStillExists(category, data) {
  return data.sites.some((site) => site.key === category.site && site.categories.some((item) => item.slug === category.slug));
}

function stat(label, value) {
  return el("div", { class: "stat" }, [
    el("p", { class: "stat-label", text: label }),
    el("strong", { text: value }),
  ]);
}

function axisDays(days) {
  if (!days.length) return [];
  const last = days.filter((day) => !day.future).length || days.length;
  const picks = new Set([1, 10, 20, last]);
  return [...picks].filter((day) => day >= 1 && day <= days.length).sort((a, b) => a - b);
}

function actionButton(label, onClick) {
  const button = el("button", { class: "retry", type: "button", text: label });
  button.addEventListener("click", onClick);
  return button;
}

function refreshStamp() {
  const node = document.querySelector("#updated");
  if (node && state.data?.generatedAt) node.textContent = updatedLabel(state.data.generatedAt);
}

function monthFromLocation() {
  const value = new URLSearchParams(window.location.search).get("month") || "";
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : "";
}

function monthOptions(selected) {
  const current = chicagoMonth(new Date());
  const [year, month] = current.split("-").map(Number);
  const months = [];
  for (let i = 0; i < 24; i += 1) {
    const date = new Date(Date.UTC(year, month - 1 - i, 1));
    months.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  if (selected && !months.includes(selected)) months.push(selected);
  return months;
}

function chicagoMonth(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year").value;
  const month = parts.find((part) => part.type === "month").value;
  return `${year}-${month}`;
}

function longMonth(month) {
  const [year, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, m - 1, 1)));
}

function longDay(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function clock(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

function updatedLabel(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return "Updated just now";
  if (minutes === 1) return "Updated 1 minute ago";
  if (minutes < 60) return `Updated ${minutes} minutes ago`;
  return `Updated ${clock(iso)} CT`;
}

function formatInt(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(Number(value) || 0));
}

function formatShare(value) {
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(Number(value) || 0)}%`;
}

function compactViews(views) {
  if (views >= 1000) {
    const scaled = views / 1000;
    const text = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1).replace(/\.0$/, "");
    return `${text}k`;
  }
  return formatInt(views);
}

function signedMoney(amount) {
  const money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Math.abs(Math.round(Number(amount) || 0)));
  return `+${money}`;
}

function shortName(site) {
  if (site.key === "nashville") return "Nashville";
  if (site.key === "realtn") return "Real TN";
  return site.name;
}

function siteName(key) {
  if (key === "nashville") return "Nashville To Do";
  if (key === "realtn") return "Real Tennessee";
  return key;
}

function hostName(url) {
  try { return new URL(url).host; } catch { return ""; }
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
  } catch {
    return "";
  }
  return "";
}

function rankClass(index) {
  if (index === 0) return "gold";
  if (index === 1) return "silver";
  if (index === 2) return "bronze";
  return "";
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

function svgEl(tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}
