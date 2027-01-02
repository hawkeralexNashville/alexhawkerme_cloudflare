const TIMEZONE = "America/Chicago";
const app = document.querySelector("#app");

const FACEBOOK_GOAL = {
  baseline: { views: 13_000_000 },
  tier1: { views: 15_000_000 },
  stretch: { views: 16_000_000 },
};

const state = {
  month: monthFromLocation(),
  data: null,
  umami: null,
  facebook: null,
  view: "all",
  site: "all",
  topN: 10,
  sort: "views",
  query: "",
  category: null,
  fbTopN: 10,
  fbSort: "views",
  fbQuery: "",
  fbTopic: null,
  fbType: null,
  loading: false,
  facebookUploading: false,
  facebookNotice: "",
  facebookError: "",
  facebookHistory: [],
  facebookRestoring: "",
  storageConfigured: null,
};

const SITE_CLASS = { nashville: "nashville", realtn: "realtn", facebook: "facebook" };
const SITE_MARK = { nashville: "N", realtn: "T", facebook: "f" };
const FB_BARS = ["#3556e8", "#6366f1", "#0ea5e9", "#7c3aed", "#0891b2", "#2563eb", "#c026d3", "#0284c7", "#4f46e5", "#06b6d4"];
const NASH_BARS = ["#ff4d3a", "#ff7a45", "#e23d8c", "#ffb020", "#c2410c", "#fb7185", "#f59e0b", "#b91c1c"];
const TN_BARS = ["#0c9a86", "#14b8a6", "#0ea5e9", "#2563eb", "#22c55e", "#0891b2", "#6366f1", "#059669"];

boot();

function boot() {
  renderSkeleton();
  load();
  setInterval(refreshStamp, 30_000);
  window.addEventListener("resize", layoutMeterFlags);
  if (document.fonts?.ready) document.fonts.ready.then(layoutMeterFlags);
}

async function load() {
  state.loading = true;
  const refresh = document.querySelector(".refresh");
  if (refresh) refresh.disabled = true;
  const month = state.month || chicagoMonth(new Date());
  try {
    const [umami, facebook, history] = await Promise.all([
      fetchUmami(),
      fetchFacebook(month),
      fetchFacebookHistory(month),
    ]);
    if (umami.status === "auth" || facebook.status === "auth" || history.status === "auth") {
      renderAuth();
      return;
    }
    state.umami = umami;
    state.facebook = facebook;
    state.facebookHistory = history.status === "ready" ? history.uploads : [];
    state.storageConfigured = facebook.storageConfigured ?? state.storageConfigured;
    state.data = umami.status === "ready" ? umami.data : null;
    if (state.category && state.data && !categoryStillExists(state.category, state.data)) state.category = null;
    if (state.fbTopic && facebook.status === "ready" && !facebook.data.topics.some((topic) => topic.slug === state.fbTopic)) {
      state.fbTopic = null;
    }
    if (state.fbType && facebook.status === "ready" && !facebook.data.postTypes.some((type) => type.slug === state.fbType)) {
      state.fbType = null;
    }
    renderDashboard();
  } catch {
    renderTrouble("The dashboard could not reach the server.");
  } finally {
    state.loading = false;
    const button = document.querySelector(".refresh");
    if (button) button.disabled = false;
  }
}

async function fetchUmami() {
  const params = new URLSearchParams();
  if (state.month) params.set("month", state.month);
  const query = params.toString();
  const response = await fetch(`/rojesh/api/dashboard${query ? `?${query}` : ""}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) return { status: "auth" };
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 || payload.code === "UNAUTHENTICATED") return { status: "auth" };
  if (payload.code === "MISSING_UMAMI_KEY") return { status: "missing-key" };
  if (!response.ok) return { status: "error", message: payload.error || "The blogs could not load live stats." };
  return { status: "ready", data: payload };
}

async function fetchFacebookHistory(month) {
  try {
    const response = await fetch(`/rojesh/api/facebook-history?month=${encodeURIComponent(month)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const type = response.headers.get("content-type") || "";
    if (response.status === 401 || type.includes("text/html")) return { status: "auth", uploads: [] };
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return { status: "error", uploads: [] };
    return { status: "ready", uploads: Array.isArray(payload.uploads) ? payload.uploads : [] };
  } catch {
    return { status: "error", uploads: [] };
  }
}

async function fetchFacebook(month) {
  const api = await readFacebookResponse(
    await fetch(`/rojesh/api/facebook?month=${encodeURIComponent(month)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    }),
    month,
  );
  if (api.status === "ready" || api.status === "auth") return api;
  if (api.status === "missing" || api.status === "error") {
    const fallback = await readFacebookResponse(
      await fetch(`/rojesh/monthly-dashboard/data/facebook-${month}.json`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      }),
      month,
    );
    if (fallback.status === "ready" || fallback.status === "auth") {
      return { ...fallback, storageConfigured: api.storageConfigured };
    }
    if (api.status === "missing" || fallback.status === "missing") {
      return { status: "missing", storageConfigured: api.storageConfigured };
    }
  }
  return api;
}

async function readFacebookResponse(response, month) {
  const type = response.headers.get("content-type") || "";
  const storageHeader = response.headers.get("X-Storage-Configured");
  const storageConfigured = storageHeader == null ? undefined : storageHeader === "true";
  if (response.status === 401 || type.includes("text/html")) return { status: "auth" };
  if (response.status === 404) return { status: "missing", storageConfigured };
  const payload = await response.json().catch(() => null);
  if (payload?.code === "UNAUTHENTICATED") return { status: "auth" };
  if (!response.ok) return { status: "error", storageConfigured: payload?.storageConfigured ?? storageConfigured };
  if (!payload || payload.month !== month || !snapshotIsClean(payload) || !payload.summary) {
    return { status: "error", storageConfigured: payload?.storageConfigured ?? storageConfigured };
  }
  return {
    status: "ready",
    data: payload,
    storageConfigured: payload.storageConfigured ?? storageConfigured,
  };
}

function snapshotIsClean(value) {
  const keys = [];
  walkKeys(value, keys);
  return !keys.some((key) => /earn|monetiz|revenue|stars|\busd\b/i.test(key));
}

function walkKeys(value, keys) {
  if (Array.isArray(value)) {
    value.forEach((item) => walkKeys(item, keys));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    keys.push(key);
    walkKeys(child, keys);
  }
}

function renderSkeleton() {
  app.replaceChildren(
    el("div", { class: "skeleton", style: "height:3.2rem;margin-top:1.2rem" }),
    el("div", { class: "summary" }, [
      el("div", { class: "skeleton" }),
      el("div", { class: "skeleton" }),
      el("div", { class: "skeleton" }),
    ]),
    el("div", { class: "goals" }, [
      el("div", { class: "skeleton" }),
      el("div", { class: "skeleton" }),
    ]),
  );
}

function renderSetup() {
  return el("section", { class: "setup" }, [
    el("p", { class: "eyebrow", text: "One secret left" }),
    el("h2", { text: "Umami isn’t connected yet" }),
    el("p", { class: "cheer", text: "The blogs are ready. They need the Umami API key before the live numbers can load. Facebook still reads its manual snapshot." }),
    el("ol", {}, [
      el("li", {}, ["Add a Cloudflare Worker secret named ", el("code", { text: "UMAMI_API_KEY" }), "."]),
      el("li", { text: "Store it with the other Worker secrets, then refresh this page." }),
      el("li", { text: "Refresh this page. Nashville To Do and Real Tennessee will load together." }),
    ]),
    actionButton("Refresh", () => load()),
  ]);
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
  section.append(actionButton("Try again", () => load()));
  app.replaceChildren(section);
}

function renderDashboard() {
  const data = state.data;
  const label = data?.label || (state.facebook?.data ? longMonth(state.facebook.data.month) : "Monthly");
  document.title = `${label} · Pages Dashboard`;
  const nodes = [renderFacebookBanner(), renderSwitchbar(), renderSummary()];
  if (state.view !== "facebook") nodes.push(renderBlogStatus());
  const goals = renderGoals();
  if (goals) nodes.push(goals);
  if (state.view !== "facebook" && data) {
    nodes.push(renderCategoryPanel(data), renderPostPanel(data));
  }
  if (state.view !== "blogs") nodes.push(renderFacebookBody());
  app.replaceChildren(...nodes.filter(Boolean));
  updateFootnote();
  const month = app.querySelector("#month");
  const selected = data?.month || state.facebook?.data?.month || state.month;
  if (month && selected) month.value = selected;
  requestAnimationFrame(() => {
    paintBars();
    layoutMeterFlags();
  });
}

function paintBars() {
  for (const fill of app.querySelectorAll(".fill, .bar i, .mini i")) {
    fill.style.width = fill.dataset.width || "0%";
  }
}

function renderFacebookBanner() {
  const facebook = state.facebook;
  const ready = facebook?.status === "ready";
  const missing = facebook?.status === "missing";
  const stamp = ready
    ? `Facebook last updated: ${facebookStamp(facebook.data)} (manual upload)`
    : missing
      ? "Facebook: no manual upload yet for this month"
      : "Facebook snapshot could not be read";
  const banner = el("div", {
    class: `fb-banner${ready ? "" : " missing"}`,
    role: "status",
  }, [
    el("div", { class: "fb-banner-copy" }, [
      el("strong", { text: stamp }),
      el("p", { class: "fb-banner-help", text: "Drop a Meta Business Suite CSV here, or choose Upload CSV." }),
    ]),
    facebookUploadControls(),
  ]);
  bindFacebookDrop(banner);
  const nodes = [banner, facebookHistoryPanel()];
  if (state.facebookNotice) {
    nodes.push(el("div", { class: "fb-toast", role: "status" }, [state.facebookNotice]));
  }
  if (state.facebookError) {
    nodes.push(el("div", { class: "fb-upload-error", role: "alert" }, [state.facebookError]));
  }
  return el("div", { class: "fb-banner-wrap" }, nodes);
}

function facebookHistoryPanel() {
  const month = state.facebook?.data?.month || state.month || chicagoMonth(new Date());
  const uploads = state.facebookHistory || [];
  const panel = el("section", { class: "fb-history", "aria-label": "Upload history" }, [
    el("div", { class: "fb-history-head" }, [
      el("h2", { text: "Upload history" }),
      el("p", { text: `Recent Meta CSV uploads for ${longMonth(month)}. Restore puts that snapshot back in place and recalculates the projection.` }),
    ]),
  ]);
  if (!uploads.length) {
    panel.append(el("p", { class: "fb-history-empty", text: "No saved uploads for this month yet." }));
    return panel;
  }
  const list = el("ul", { class: "fb-history-list" });
  for (const upload of uploads) {
    const range = upload.dateRange?.label || "Date range unknown";
    const when = facebookHistoryStamp(upload.uploadedAt);
    const restore = el("button", {
      class: "fb-restore",
      type: "button",
      text: state.facebookRestoring === upload.key ? "Restoring..." : "Restore this version",
    });
    if (state.facebookRestoring || state.facebookUploading) restore.disabled = true;
    restore.addEventListener("click", () => restoreFacebookUpload(upload));
    list.append(el("li", { class: "fb-history-row" }, [
      el("div", { class: "fb-history-copy" }, [
        el("strong", { text: when }),
        el("p", { text: `${range} · ${formatInt(upload.postCount)} posts · ${formatInt(upload.views)} views` }),
      ]),
      restore,
    ]));
  }
  panel.append(list);
  return panel;
}

function facebookHistoryStamp(iso) {
  if (!iso) return "Unknown time";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

async function restoreFacebookUpload(upload) {
  if (!upload?.key || state.facebookRestoring || state.facebookUploading) return;
  state.facebookRestoring = upload.key;
  state.facebookError = "";
  state.facebookNotice = "";
  renderDashboard();
  try {
    const month = upload.month || state.facebook?.data?.month || state.month;
    const response = await fetch("/rojesh/api/facebook-restore", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify({ month, key: upload.key }),
    });
    const type = response.headers.get("content-type") || "";
    if (response.status === 401 || type.includes("text/html")) {
      renderAuth();
      return;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      state.facebookError = payload.error || "That upload could not be restored.";
      return;
    }
    state.facebookNotice = `Restored ${facebookHistoryStamp(upload.uploadedAt)} — ${formatInt(payload.summary?.postCount)} posts, ${formatInt(payload.summary?.views)} views`;
    await load();
    state.facebookNotice = `Restored ${facebookHistoryStamp(upload.uploadedAt)} — ${formatInt(payload.summary?.postCount)} posts, ${formatInt(payload.summary?.views)} views`;
  } catch {
    state.facebookError = "That upload could not be restored. Try again in a moment.";
  } finally {
    state.facebookRestoring = "";
    if (state.facebook?.status !== "auth") renderDashboard();
  }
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
  if (state.facebookUploading) button.disabled = true;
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
  if (state.facebookUploading) return;
  const name = String(file?.name || "").toLowerCase();
  if (!file || (name && !name.endsWith(".csv") && file.type && !/csv|text\/plain/.test(file.type))) {
    state.facebookError = "Choose a Meta Business Suite CSV export.";
    state.facebookNotice = "";
    renderDashboard();
    return;
  }
  state.facebookUploading = true;
  state.facebookError = "";
  state.facebookNotice = "";
  renderDashboard();
  try {
    const body = new FormData();
    body.append("file", file, file.name || "facebook.csv");
    const response = await fetch("/rojesh/api/facebook-upload", {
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
    if (!payload || !payload.month || !payload.summary || !snapshotIsClean(payload)) {
      state.facebookError = "The upload finished, but the snapshot was missing the expected performance fields.";
      return;
    }
    state.month = payload.month;
    const url = new URL(window.location.href);
    url.searchParams.set("month", state.month);
    history.replaceState(null, "", url);
    state.facebook = { status: "ready", data: payload, storageConfigured: payload.storageConfigured };
    state.storageConfigured = payload.storageConfigured ?? true;
    state.fbTopic = null;
    state.fbType = null;
    const notice = `Updated ${longMonth(payload.month)} — ${formatInt(payload.summary.postCount)} posts, ${formatInt(payload.summary.views)} views`;
    state.facebookNotice = notice;
    await load();
    state.facebookNotice = notice;
  } catch {
    state.facebookError = "The CSV could not be uploaded. Try again in a moment.";
  } finally {
    state.facebookUploading = false;
    if (state.facebook?.status !== "auth") renderDashboard();
  }
}

function facebookStamp(snapshot) {
  if (snapshot?.lastUpdatedDisplay) return snapshot.lastUpdatedDisplay;
  return manualStamp(snapshot?.lastUpdated || snapshot?.updatedAt);
}

function renderSwitchbar() {
  const tabs = el("div", { class: "tabs view-tabs", role: "group", "aria-label": "Dashboard section" });
  for (const [key, label] of [
    ["all", "All Goals"],
    ["blogs", "Blogs (Live · Umami)"],
    ["facebook", "Real Tennessee Facebook (Manual Snapshot)"],
  ]) {
    const button = el("button", {
      type: "button",
      text: label,
      "aria-pressed": state.view === key ? "true" : "false",
    });
    button.addEventListener("click", () => {
      state.view = key;
      renderDashboard();
    });
    tabs.append(button);
  }
  return el("div", { class: "switchbar" }, [tabs, monthControls()]);
}

function monthControls() {
  const selected = state.data?.month || state.facebook?.data?.month || state.month || chicagoMonth(new Date());
  const select = el("select", { id: "month", "aria-label": "Month" });
  for (const month of monthOptions(selected)) {
    select.append(el("option", { value: month, text: longMonth(month) }));
  }
  select.value = selected;
  select.addEventListener("change", () => {
    state.month = select.value;
    const url = new URL(window.location.href);
    url.searchParams.set("month", state.month);
    history.replaceState(null, "", url);
    state.category = null;
    state.fbTopic = null;
    state.fbType = null;
    state.fbQuery = "";
    load();
  });
  const refresh = el("button", { class: "refresh", type: "button", text: "Refresh" });
  refresh.addEventListener("click", () => load());
  const stamp = state.data?.generatedAt
    ? updatedLabel(state.data.generatedAt)
    : state.umami?.status === "error"
      ? "Blog stats didn’t load"
      : "Blogs update when Umami is connected";
  return el("div", { class: "month-controls" }, [
    el("div", { class: "control-row" }, [select, refresh]),
    el("p", { class: "stamp", id: "updated", text: stamp }),
  ]);
}

function renderBlogStatus() {
  if (state.umami?.status === "missing-key") return renderSetup();
  if (state.umami?.status === "error") {
    const section = el("section", { class: "trouble compact" }, [
      el("h2", { text: "Blog stats didn’t load" }),
      el("p", { text: state.umami.message || "Umami didn’t return stats." }),
    ]);
    section.append(actionButton("Try the blogs again", () => load()));
    return section;
  }
  if (state.data) return renderWarnings(state.data);
  return null;
}

function renderWarnings(data) {
  if (!data.warnings?.length) return el("div");
  return el("div", { class: "banner warn" }, data.warnings.map((item) => item.message).join(" "));
}

function renderSummary() {
  const blogs = state.umami?.status === "ready" ? state.data : null;
  const facebook = state.facebook?.status === "ready" ? state.facebook.data : null;
  const nashville = blogs?.sites?.find((site) => site.key === "nashville") || null;
  const realtn = blogs?.sites?.find((site) => site.key === "realtn") || null;
  return el("section", { class: "summary", "aria-label": "Month summary" }, [
    blogKpi("Nashville To Do blog views", nashville, blogs, "nashville"),
    blogKpi("Real Tennessee blog views", realtn, blogs, "realtn"),
    facebookKpi(facebook),
  ]);
}

function blogKpi(label, site, data, extraClass) {
  const views = site?.available ? site.stats.pageviews : null;
  return tile(label, displayCount(views), blogKpiNote(site, data), extraClass);
}

function blogKpiNote(site, data) {
  if (!site) {
    if (state.umami?.status === "missing-key") return "Umami key needed for live blog stats";
    if (state.umami?.status === "error") return "Umami didn’t return blog stats";
    return "Blog stats aren’t available yet";
  }
  if (!site.available) return "This blog didn’t return stats for this month";
  const target = compactViews(site.goal.tier1.views);
  const pct = Math.round((site.stats.pageviews / Math.max(site.goal.tier1.views, 1)) * 100);
  const status = paceStatus(site, data);
  return `Target ${target} · ${pct}% of target · ${status.label}`;
}

function facebookKpi(facebook) {
  const views = facebook ? facebook.summary.views : null;
  const note = facebook
    ? `Target 15M · last updated ${shortDate(facebook.lastUpdated || facebook.updatedAt)}`
    : "No Facebook upload yet for this month";
  return tile("Real Tennessee Facebook views", displayCount(views), note, "facebook");
}

function displayCount(value) {
  return value == null ? "—" : formatInt(value);
}

function tile(label, value, note, extraClass = "") {
  return el("article", { class: `tile ${extraClass}`.trim() }, [
    el("p", { class: "tile-label", text: label }),
    el("p", { class: "tile-value", text: value }),
    el("p", { class: "tile-note", text: note }),
  ]);
}

function renderGoals() {
  const cards = [];
  if (state.view !== "facebook" && state.umami?.status === "ready") {
    cards.push(...state.data.sites.map((site) => goalCard(site, state.data)));
  }
  if (state.view !== "blogs" && state.facebook?.status === "ready") {
    const model = facebookSite(state.facebook.data);
    cards.push(goalCard(model, model.paceData));
  }
  if (!cards.length) return null;
  return el("section", { class: "goals", "aria-label": "Goal progress" }, cards);
}

function goalCard(site, data) {
  const goal = site.goal;
  const views = site.stats.pageviews;
  const status = paceStatus(site, data);
  const scale = scaleMax(site);
  const baselineViews = Number(goal.baseline?.views) || 0;
  const baselinePct = baselineViews ? (baselineViews / scale) * 100 : null;
  const tierPct = (goal.tier1.views / scale) * 100;
  const stretchPct = (goal.stretch.views / scale) * 100;
  const fillPct = Math.min(100, (views / scale) * 100);
  const pacePct = data.isCurrent ? data.monthProgress * tierPct : null;
  const goldAt = fillPct > stretchPct ? `${(stretchPct / Math.max(fillPct, 0.01)) * 100}%` : "100%";

  const track = el("div", { class: "track" }, [
    el("div", { class: "fill", "data-width": `${fillPct}%`, style: `--gold-at:${goldAt}` }),
    baselinePct != null
      ? el("span", { class: "tick baseline", style: `left:${baselinePct}%`, title: markerLabel(goal.baseline, "Baseline") })
      : null,
    el("span", { class: "tick target", style: `left:${tierPct}%`, title: markerLabel(goal.tier1, "Target") }),
    el("span", { class: "tick stretch", style: `left:${stretchPct}%`, title: markerLabel(goal.stretch, "Stretch") }),
  ]);
  if (pacePct != null) {
    track.append(el("span", {
      class: "pace",
      style: `left:${pacePct}%`,
      title: `Today is ${Math.round(data.monthProgress * 100)}% through ${data.label}`,
    }));
  }
  const meterScale = el("div", {
    class: "meter-scale",
    "data-baseline-pct": baselinePct == null ? "" : String(baselinePct),
    "data-target-pct": String(tierPct),
    "data-stretch-pct": String(stretchPct),
  }, [
    el("div", { class: "flag-row above" }, [
      markerFlag("target", `Target ${compactViews(goal.tier1.views)}`),
    ]),
    track,
    el("div", { class: "flag-row below" }, [
      baselineViews ? markerFlag("baseline", `Baseline ${compactViews(baselineViews)}`) : null,
      markerFlag("stretch", `Stretch ${compactViews(goal.stretch.views)}`),
    ]),
  ]);

  const card = el("article", {
    class: `goal ${SITE_CLASS[site.key] || ""} ${status.tone === "hot" ? "stretch-hit" : ""}`.trim(),
  }, [
    el("div", { class: "goal-head" }, [
      el("div", { class: "mark" }, [
        el("span", { class: "badge", text: SITE_MARK[site.key] || site.name.slice(0, 1) }),
        el("div", {}, [
          el("h2", { text: site.name }),
          el("p", { text: site.kicker || hostName(site.url) }),
        ]),
      ]),
      el("span", { class: `pill ${status.tone}`, text: status.label }),
    ]),
    el("p", { class: "figure" }, [
      formatInt(views),
      el("span", { text: site.unitLabel || "pageviews this month" }),
    ]),
    el("div", { class: "stat-grid" }, goalStats(site)),
    el("div", { class: "meter", role: "img", "aria-label": meterLabel(site, data, status) }, [
      meterScale,
      legend(goal, data, pacePct),
    ]),
    el("p", { class: "need", text: needLine(site) }),
    el("p", { class: "fine", text: paceLine(site, data) }),
    site.projectionNote
      ? el("p", { class: "fine projection-note" }, [
        site.projectionLabel ? el("strong", { text: `${site.projectionLabel}. ` }) : null,
        site.projectionNote,
      ])
      : null,
    site.lastUpdated ? el("p", { class: "fine", text: `Last updated ${site.lastUpdated}` }) : null,
    chartCard(site, data),
  ]);
  if (!site.available) {
    card.append(el("p", { class: "banner warn", text: `${site.name} didn’t return stats for this month.` }));
  }
  return card;
}

function markerFlag(kind, text) {
  return el("span", {
    class: `flag ${kind}`,
    text,
  });
}

function layoutMeterFlags() {
  for (const meter of app.querySelectorAll(".meter-scale")) {
    layoutMeterFlag(meter);
  }
}

function layoutMeterFlag(meter) {
  const track = meter.querySelector(".track");
  const baseline = meter.querySelector(".flag.baseline");
  const target = meter.querySelector(".flag.target");
  const stretch = meter.querySelector(".flag.stretch");
  if (!track || !target || !stretch) return;
  const width = track.clientWidth;
  if (!width) return;
  const targetPct = Number(meter.dataset.targetPct);
  const stretchPct = Number(meter.dataset.stretchPct);
  if (baseline && meter.dataset.baselinePct) {
    placeFlag(baseline, Number(meter.dataset.baselinePct), width);
  }
  placeFlag(target, targetPct, width);
  placeFlag(stretch, stretchPct, width);
  keepBelowFlagsApart(baseline, stretch, width);
}

function keepBelowFlagsApart(baseline, stretch, width) {
  if (!baseline || !stretch) return;
  if (window.matchMedia("(max-width: 720px)").matches) return;
  const gap = 3;
  const baselineBox = flagBox(baseline);
  const stretchBox = flagBox(stretch);
  if (baselineBox.right + gap <= stretchBox.left) return;
  const overlap = baselineBox.right + gap - stretchBox.left;
  const nextLeft = Math.max(0, baselineBox.left - overlap);
  baseline.style.left = `${nextLeft}px`;
  baseline.style.transform = "none";
  const nudged = flagBox(baseline);
  if (nudged.right + gap > stretchBox.left) {
    const maxStretchLeft = Math.max(0, width - stretch.offsetWidth);
    stretch.style.left = `${Math.min(maxStretchLeft, nudged.right + gap)}px`;
    stretch.style.transform = "none";
  }
}

function flagBox(flag) {
  const left = flag.getBoundingClientRect().left - flag.parentElement.getBoundingClientRect().left;
  return { left, right: left + flag.offsetWidth };
}

function placeFlag(flag, tickPct, width) {
  const flagW = flag.offsetWidth;
  const tickX = (Number(tickPct) / 100) * width;
  let shift = 0;
  const overflowRight = tickX + flagW / 2 - width;
  const overflowLeft = flagW / 2 - tickX;
  if (overflowRight > 0.5) shift = -overflowRight;
  else if (overflowLeft > 0.5) shift = overflowLeft;
  flag.style.left = `${tickPct}%`;
  flag.style.transform = shift ? `translateX(calc(-50% + ${shift}px))` : "translateX(-50%)";
}

function legend(goal, data, pacePct) {
  const items = [
    el("span", { class: "progress-key" }, [el("i"), "Current progress"]),
    goal.baseline?.views
      ? el("span", { class: "baseline-key" }, [el("i"), markerLabel(goal.baseline, "Baseline")])
      : null,
    el("span", { class: "target-key" }, [el("i"), markerLabel(goal.tier1, "Target")]),
    el("span", { class: "stretch-key" }, [el("i"), markerLabel(goal.stretch, "Stretch")]),
  ];
  if (pacePct != null) {
    items.push(el("span", { class: "pace-key" }, [
      el("i"),
      `Today · ${Math.round(data.monthProgress * 100)}% of ${data.label.split(" ")[0]}`,
    ]));
  }
  const keys = el("div", { class: "legend" }, items);
  if (pacePct == null) return keys;
  return el("div", { class: "legend-block" }, [
    keys,
    el("p", {
      class: "fine pace-note",
      text: "Dotted line: where the bar needs to be today to stay on pace for Target.",
    }),
  ]);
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
  const color = site.key === "facebook" ? "#3556e8" : site.key === "realtn" ? "#0c9a86" : "#ff4d3a";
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
      el("span", { text: chartTip(day, site) }),
    );
    const ratio = clientRatio == null ? (index + 0.5) / days.length : clientRatio;
    const host = svg.getBoundingClientRect();
    const tipWidth = tip.offsetWidth || 140;
    const center = Math.min(host.width - tipWidth / 2 - 6, Math.max(tipWidth / 2 + 6, ratio * host.width));
    tip.style.left = `${center}px`;
    svg.setAttribute("aria-label", `${longDay(day.date)}, ${chartTip(day, site)}`);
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

function goalStats(site) {
  const progress = milestoneProgress(site);
  const stats = [
    progress.status === "none"
      ? stat("Of target", `${Math.round(progress.targetPct * 100)}%`)
      : stat("Of stretch", `${Math.round(progress.stretchPct * 100)}%`),
  ];
  if (site.postsPublished != null) {
    stats.push(stat("Posts published", formatInt(site.postsPublished)));
    stats.push(stat("Daily avg views", formatInt(site.dailyAverage)));
  } else {
    stats.push(stat("Daily avg pageviews", formatInt(site.dailyAverage)));
  }
  stats.push(stat("Projected total", formatInt(site.projectedPageviews)));
  return stats;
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
    const categories = visibleCategories(site.categories);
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

function renderFacebookBody() {
  if (state.facebook?.status === "ready") {
    return el("div", { id: "facebook-panel" }, [
      renderFacebookInsights(state.facebook.data),
      renderFacebookPosts(state.facebook.data),
    ]);
  }
  if (state.facebook?.status === "missing") return renderFacebookEmpty();
  return el("section", { class: "setup facebook-empty" }, [
    el("p", { class: "eyebrow", text: "Manual snapshot" }),
    el("h2", { text: "This Facebook file couldn’t be read" }),
    el("p", { class: "cheer", text: "The snapshot for this month was missing the expected performance fields, so it was left off the page. The blogs are unaffected." }),
  ]);
}

function renderFacebookEmpty() {
  return el("section", { class: "setup facebook-empty" }, [
    el("p", { class: "eyebrow", text: "Manual snapshot" }),
    el("h2", { text: "No Facebook upload yet for this month" }),
    el("p", { class: "cheer", text: "Real Tennessee Facebook comes from a Meta Business Suite export. This month doesn’t have one yet, so there’s nothing to chart. Use Upload CSV to add the latest export." }),
  ]);
}

function renderFacebookInsights(fb) {
  return el("section", { class: "panel", id: "fb-insights" }, [
    el("div", { class: "panel-head" }, [
      el("div", {}, [
        el("p", { class: "eyebrow", text: "Facebook" }),
        el("h2", { text: "What performed" }),
        el("p", { class: "cheer", text: "Formats and topics from posts published in this snapshot. Click a bar to filter the list." }),
      ]),
    ]),
    facebookInsightsBody(fb),
  ]);
}

function facebookInsightsBody(fb) {
  const typeMax = Math.max(1, ...fb.postTypes.map((type) => type.views));
  const topics = visibleCategories(fb.topics);
  const topicMax = Math.max(1, ...topics.map((topic) => topic.views));
  return el("div", { class: "cat-groups", id: "fb-insights-body" }, [
    el("div", { class: "cat-group" }, [
      el("h3", { text: "Post types" }),
      ...fb.postTypes.map((type, index) => facebookBar(type, typeMax, FB_BARS[index % FB_BARS.length], state.fbType === type.slug, () => {
        state.fbType = state.fbType === type.slug ? null : type.slug;
        refreshFacebook();
      })),
    ]),
    el("div", { class: "cat-group" }, [
      el("h3", { text: "Top topics" }),
      ...(topics.length
        ? topics.map((topic, index) => facebookBar(topic, topicMax, FB_BARS[(index + 3) % FB_BARS.length], state.fbTopic === topic.slug, () => {
          state.fbTopic = state.fbTopic === topic.slug ? null : topic.slug;
          refreshFacebook();
        }))
        : [el("p", { class: "empty", text: "No matched topics in this snapshot yet." })]),
    ]),
  ]);
}

function facebookBar(item, max, color, pressed, onClick) {
  const button = el("button", {
    class: "cat",
    type: "button",
    "aria-pressed": pressed ? "true" : "false",
  }, [
    el("span", { class: "cat-name", text: item.name }),
    el("span", { class: "bar", "aria-hidden": "true" }, [
      el("i", { "data-width": `${(item.views / max) * 100}%`, style: `--bar:${color}` }),
    ]),
    el("span", { class: "cat-meta", text: `${formatInt(item.views)} · avg ${formatInt(item.avgViews)} · ${formatShare(item.sharePct, item.views)}` }),
  ]);
  button.addEventListener("click", () => {
    onClick();
    document.querySelector("#fb-posts")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  return button;
}

function renderFacebookPosts(fb) {
  const search = el("input", {
    type: "search",
    placeholder: "Search posts",
    value: state.fbQuery,
    "aria-label": "Search Facebook posts",
  });
  search.addEventListener("input", () => {
    state.fbQuery = search.value;
    const list = document.querySelector("#fb-post-list");
    if (list) list.replaceWith(facebookPostList(fb));
    requestAnimationFrame(paintBars);
  });
  const sort = el("select", { class: "sort", "aria-label": "Sort Facebook posts" }, [
    el("option", { value: "views", text: "Most views" }),
    el("option", { value: "interactions", text: "Most interactions" }),
    el("option", { value: "shares", text: "Most shares" }),
    el("option", { value: "follows", text: "Most net follows" }),
  ]);
  sort.value = state.fbSort;
  sort.addEventListener("change", () => {
    state.fbSort = sort.value;
    refreshFacebook();
  });
  return el("section", { class: "panel", id: "fb-posts" }, [
    el("div", { class: "panel-head" }, [
      el("div", {}, [
        el("p", { class: "eyebrow", text: "Posts" }),
        el("h2", { text: "Top Facebook posts" }),
      ]),
      el("div", { class: "tools" }, [
        facebookTopToggle(fb),
        el("label", { class: "search" }, [search]),
        sort,
        facebookClear(),
      ]),
    ]),
    facebookPostList(fb),
  ]);
}

function facebookTopToggle(fb) {
  const seg = el("div", { class: "seg", id: "fb-top", role: "group", "aria-label": "How many Facebook posts" });
  for (const count of [10, 20]) {
    const button = el("button", {
      type: "button",
      text: `Top ${count}`,
      "aria-pressed": state.fbTopN === count ? "true" : "false",
    });
    button.addEventListener("click", () => {
      state.fbTopN = count;
      refreshFacebook();
    });
    seg.append(button);
  }
  return seg;
}

function facebookClear() {
  const labels = [];
  const fb = state.facebook?.data;
  if (state.fbTopic && fb) labels.push(fb.topics.find((topic) => topic.slug === state.fbTopic)?.name || state.fbTopic);
  if (state.fbType && fb) labels.push(fb.postTypes.find((type) => type.slug === state.fbType)?.name || state.fbType);
  if (!labels.length) return el("span", { class: "clear-slot", id: "fb-clear" });
  const button = el("button", {
    class: "text-button clear clear-slot",
    id: "fb-clear",
    type: "button",
    text: `Clear filter · ${labels.join(" · ")}`,
  });
  button.addEventListener("click", () => {
    state.fbTopic = null;
    state.fbType = null;
    refreshFacebook();
  });
  return button;
}

function facebookPostList(fb) {
  const posts = filteredFacebookPosts(fb);
  if (!posts.length) {
    return el("div", { class: "posts", id: "fb-post-list" }, [
      el("p", { class: "empty", text: state.fbQuery ? "No posts match that search." : "None of the top posts match that filter." }),
    ]);
  }
  const max = Math.max(1, ...posts.map((post) => post.views));
  return el("div", { class: "posts", id: "fb-post-list" }, posts.map((post, index) => facebookPostRow(post, index, max)));
}

function facebookPostRow(post, index, max) {
  const href = safeUrl(post.permalink);
  const title = href
    ? el("a", { class: "post-title", href, target: "_blank", rel: "noopener noreferrer", text: post.headline })
    : el("span", { class: "post-title", text: post.headline });
  return el("article", { class: "post" }, [
    el("span", { class: `rank ${rankClass(index)}`, text: String(index + 1) }),
    el("div", {}, [
      title,
      el("div", { class: "tags" }, [
        el("span", { class: "tag facebook", text: post.postType }),
        el("span", { class: "tag", text: post.topic }),
        el("span", { class: "tag", text: shortStamp(post.publishTime) }),
      ]),
      el("p", { class: "post-meta engage", text: `${formatInt(post.reactions)} reactions · ${formatInt(post.comments)} comments · ${formatInt(post.shares)} shares · ${signedCount(post.netFollows)} net follows` }),
    ]),
    el("div", { class: "post-stats" }, [
      el("strong", { text: formatInt(post.views) }),
      el("span", { class: "mini", "aria-hidden": "true" }, [
        el("i", { "data-width": `${(post.views / max) * 100}%`, style: "--bar:#3556e8" }),
      ]),
      el("span", { class: "post-meta", text: "views" }),
    ]),
  ]);
}

function filteredFacebookPosts(fb) {
  const topicName = fb.topics.find((topic) => topic.slug === state.fbTopic)?.name;
  const typeName = fb.postTypes.find((type) => type.slug === state.fbType)?.name;
  const query = state.fbQuery.trim().toLowerCase();
  let posts = fb.topPosts.slice();
  if (topicName) posts = posts.filter((post) => post.topic === topicName);
  if (typeName) posts = posts.filter((post) => post.postType === typeName);
  if (query) {
    posts = posts.filter((post) => `${post.headline} ${post.topic} ${post.postType}`.toLowerCase().includes(query));
  }
  posts.sort((a, b) => {
    if (state.fbSort === "interactions") return b.interactions - a.interactions || b.views - a.views;
    if (state.fbSort === "shares") return b.shares - a.shares || b.views - a.views;
    if (state.fbSort === "follows") return b.netFollows - a.netFollows || b.views - a.views;
    return b.views - a.views || a.headline.localeCompare(b.headline);
  });
  return posts.slice(0, state.fbTopN);
}

function refreshFacebook() {
  const fb = state.facebook?.data;
  if (!fb) return;
  const insights = document.querySelector("#fb-insights-body");
  if (insights) insights.replaceWith(facebookInsightsBody(fb));
  const list = document.querySelector("#fb-post-list");
  if (list) list.replaceWith(facebookPostList(fb));
  const clear = document.querySelector("#fb-clear");
  if (clear) clear.replaceWith(facebookClear());
  const top = document.querySelector("#fb-top");
  if (top) top.replaceWith(facebookTopToggle(fb));
  requestAnimationFrame(paintBars);
}

function facebookSite(fb) {
  const views = fb.summary.views;
  const projected = fb.summary.projectedViews;
  const open = fb.summary.daysCovered < fb.summary.daysInMonth;
  return {
    key: "facebook",
    name: "Real Tennessee Facebook",
    url: "https://www.facebook.com/realtennessee",
    kicker: "Manual snapshot · facebook.com/realtennessee",
    goal: FACEBOOK_GOAL,
    available: true,
    unitLabel: "views this month",
    chartNoun: "views",
    stats: { pageviews: views, visitors: fb.summary.viewers },
    dailyAverage: fb.summary.dailyAverage,
    projectedPageviews: projected,
    projectionLabel: fb.summary.projectionLabel || "",
    projectionNote: fb.summary.projectionNote || "",
    postsPublished: fb.summary.postCount,
    lastUpdated: facebookStamp(fb),
    daily: facebookDays(fb),
    paceData: {
      label: longMonth(fb.month),
      isCurrent: open,
      monthProgress: fb.summary.daysInMonth ? fb.summary.daysCovered / fb.summary.daysInMonth : 1,
      early: fb.summary.daysCovered < 3,
    },
  };
}

function facebookDays(fb) {
  const byDate = new Map((fb.dailyViews || []).map((day) => [day.date, day]));
  const [year, month] = fb.month.split("-").map(Number);
  const days = [];
  for (let day = 1; day <= fb.summary.daysInMonth; day += 1) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const row = byDate.get(date);
    const future = date > fb.dateRange.end;
    days.push({
      date,
      pageviews: future ? null : (row?.views || 0),
      postCount: future ? null : (row?.postCount || 0),
      future,
    });
  }
  return days;
}

function chartTip(day, site) {
  if (day.future) return "Later this month";
  if (day.postCount != null) {
    const posts = day.postCount === 1 ? "1 post" : `${formatInt(day.postCount)} posts`;
    return `${formatInt(day.pageviews)} views · ${posts}`;
  }
  return `${formatInt(day.pageviews)} ${site.chartNoun || "pageviews"}`;
}

function updateFootnote() {
  const node = document.querySelector("#footnote-copy");
  if (!node) return;
  const facebook = state.facebook?.status === "ready" ? state.facebook.data : null;
  const when = facebook ? `last updated ${facebookStamp(facebook)}` : "no upload for the selected month yet";
  node.textContent = `Nashville To Do and Real Tennessee track live through Umami. Real Tennessee Facebook is updated manually from a Meta export (${when}). Final monthly numbers are verified in Google Analytics and Meta.`;
}

function manualStamp(iso) {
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

function shortStamp(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

function shortDate(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

function signedCount(value) {
  const number = Math.round(Number(value) || 0);
  const text = formatInt(Math.abs(number));
  return number < 0 ? `-${text}` : text;
}

function scaleMax(site) {
  const current = Math.max(0, Number(site.stats.pageviews) || 0);
  const stretch = site.goal.stretch.views;
  if (current <= stretch) return stretch * 1.12;
  return current * 1.06;
}

function paceStatus(site, data) {
  const views = site.stats.pageviews;
  const goal = site.goal;
  const progress = Math.min(1, Math.max(0, Number(data.monthProgress) || 0));
  if (views >= goal.stretch.views) return { label: "Stretch hit", tone: "hot" };
  if (!data.isCurrent) {
    if (views >= goal.tier1.views) return { label: "Target hit", tone: "good" };
    return { label: "Month closed", tone: "quiet" };
  }
  if (views >= goal.tier1.views) {
    const stretchLine = goal.stretch.views * progress;
    if (site.projectedPageviews >= goal.stretch.views || views >= stretchLine) {
      return { label: "On stretch pace", tone: "good" };
    }
    return { label: "Behind stretch pace", tone: "warn" };
  }
  const targetLine = goal.tier1.views * progress;
  if (site.projectedPageviews >= goal.tier1.views || views >= targetLine) {
    return { label: "On target pace", tone: "good" };
  }
  return { label: "Behind target pace", tone: "warn" };
}

function milestoneProgress(site) {
  const views = Math.max(0, Math.round(Number(site.stats.pageviews) || 0));
  const target = site.goal.tier1.views;
  const stretch = site.goal.stretch.views;
  let status = "none";
  if (views >= stretch) status = "stretch";
  else if (views >= target) status = "target";
  return {
    status,
    viewsToTarget: Math.max(0, target - views),
    viewsToStretch: Math.max(0, stretch - views),
    pastStretch: Math.max(0, views - stretch),
    targetPct: target ? views / target : 0,
    stretchPct: stretch ? views / stretch : 0,
  };
}

function needLine(site) {
  const progress = milestoneProgress(site);
  const targetPct = Math.round(progress.targetPct * 100);
  const stretchPct = Math.round(progress.stretchPct * 100);
  if (progress.status === "stretch") {
    return `Stretch reached · ${formatInt(progress.pastStretch)} views past Stretch · ${stretchPct}% of Stretch`;
  }
  if (progress.status === "target") {
    return `Target reached · ${stretchPct}% of Stretch · ${formatInt(progress.viewsToStretch)} views to Stretch`;
  }
  return `${targetPct}% of Target · ${formatInt(progress.viewsToTarget)} views to Target · ${formatInt(progress.viewsToStretch)} views to Stretch`;
}

function paceLine(site, data) {
  const projected = `${formatInt(site.projectedPageviews)} projected by month-end`;
  if (!data.isCurrent) return `${data.label} is closed. ${formatInt(site.stats.pageviews)} is the final total.`;
  if (data.early) return `It’s early in the month, so this pace will swing as the days fill in. ${projected}.`;
  if (site.stats.pageviews >= site.goal.stretch.views) return `Past Stretch, and the month is still open. ${projected}.`;
  if (site.stats.pageviews >= site.goal.tier1.views) {
    const stretchLine = site.goal.stretch.views * data.monthProgress;
    if (site.stats.pageviews >= stretchLine || site.projectedPageviews >= site.goal.stretch.views) {
      return `Target hit, and ahead of a straight-line pace to Stretch. ${projected}.`;
    }
    return `Target hit, and behind a straight-line pace to Stretch. ${projected}.`;
  }
  const targetLine = site.goal.tier1.views * data.monthProgress;
  if (site.stats.pageviews >= targetLine || site.projectedPageviews >= site.goal.tier1.views) {
    return `Ahead of a straight-line pace to Target. ${projected}.`;
  }
  return `Behind a straight-line pace to Target. ${projected}.`;
}

function meterLabel(site, data, status) {
  const noun = site.chartNoun || "pageviews";
  const baseline = site.goal.baseline?.views
    ? ` Baseline is ${compactViews(site.goal.baseline.views)}.`
    : "";
  return `${site.name} in ${data.label}: ${formatInt(site.stats.pageviews)} ${noun}, ${status.label}.${baseline} Target is ${compactViews(site.goal.tier1.views)}. Stretch is ${compactViews(site.goal.stretch.views)}.`;
}

function markerLabel(step, name) {
  return `${compactViews(step.views)} ${name}`;
}

function isUncategorized(category) {
  const name = String(category?.name || "").trim().toLowerCase();
  const slug = String(category?.slug || "").trim().toLowerCase();
  return name === "uncategorized" || slug === "uncategorized";
}

function visibleCategories(categories) {
  return (Array.isArray(categories) ? categories : []).filter((category) => !isUncategorized(category));
}

function categoryStillExists(category, data) {
  return data.sites.some((site) => site.key === category.site && visibleCategories(site.categories).some((item) => item.slug === category.slug));
}

function stat(label, value, title) {
  return el("div", { class: "stat", title: title || null }, [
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

function formatShare(value, views) {
  if ((Number(value) || 0) === 0 && Number(views) > 0) return "<0.1%";
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(Number(value) || 0)}%`;
}

function compactViews(views) {
  const absolute = Math.abs(Number(views) || 0);
  if (absolute >= 1_000_000) {
    const scaled = views / 1_000_000;
    const text = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1).replace(/\.0$/, "");
    return `${text}M`;
  }
  if (absolute >= 1000) {
    const scaled = views / 1000;
    const text = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1).replace(/\.0$/, "");
    return `${text}k`;
  }
  return formatInt(views);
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
