const TIMEZONE = "America/Chicago";
const app = document.querySelector("#app");

const state = {
  month: monthFromLocation(),
  facebook: null,
  facebookHistory: [],
  loading: false,
  facebookUploading: false,
  facebookRestoring: "",
  facebookNotice: "",
  facebookError: "",
};

boot();

function boot() {
  renderSkeleton();
  load();
}

async function load() {
  state.loading = true;
  const month = state.month || chicagoMonth(new Date());
  state.month = month;
  try {
    const [facebook, history] = await Promise.all([
      fetchFacebook(month),
      fetchFacebookHistory(month),
    ]);
    if (facebook.status === "auth" || history.status === "auth") {
      renderAuth();
      return;
    }
    state.facebook = facebook;
    state.facebookHistory = history.status === "ready" ? history.uploads : [];
    renderPage();
  } catch {
    renderTrouble("This page could not reach the server.");
  } finally {
    state.loading = false;
  }
}

async function fetchFacebook(month) {
  const response = await fetch(`/create/api/facebook?month=${encodeURIComponent(month)}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    credentials: "same-origin",
  });
  const type = response.headers.get("content-type") || "";
  if (response.status === 401 || type.includes("text/html")) return { status: "auth" };
  if (response.status === 404) return { status: "missing" };
  const payload = await response.json().catch(() => null);
  if (payload?.code === "UNAUTHENTICATED") return { status: "auth" };
  if (!response.ok || !payload || payload.month !== month || !payload.summary) {
    return { status: "error", message: payload?.error || "The Facebook snapshot could not be loaded." };
  }
  return { status: "ready", data: payload };
}

async function fetchFacebookHistory(month) {
  try {
    const response = await fetch(`/create/api/facebook-history?month=${encodeURIComponent(month)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "same-origin",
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

function renderSkeleton() {
  app.replaceChildren(
    el("div", { class: "skeleton", style: "height:3.2rem" }),
    el("div", { class: "skeleton", style: "height:8rem" }),
  );
}

function renderAuth() {
  app.replaceChildren(el("section", { class: "trouble" }, [
    el("h2", { text: "Sign in again" }),
    el("p", { text: "This session has expired. Sign in to open this page." }),
    el("a", { class: "retry", href: "/create/facebook-uploads/" }, ["Sign in"]),
  ]));
}

function renderTrouble(message) {
  const section = el("section", { class: "trouble" }, [
    el("h2", { text: "Uploads didn’t load" }),
    el("p", { text: message }),
  ]);
  const button = el("button", { class: "retry", type: "button", text: "Try again" });
  button.addEventListener("click", () => load());
  section.append(button);
  app.replaceChildren(section);
}

function renderPage() {
  const facebook = state.facebook?.status === "ready" ? state.facebook.data : null;
  document.title = `${longMonth(state.month)} · Facebook uploads`;
  const nodes = [
    renderIntro(facebook),
    renderToolbar(),
    renderFacebookBanner(),
    facebookHistoryPanel(),
  ];
  app.replaceChildren(...nodes.filter(Boolean));
  const select = app.querySelector("#month");
  if (select) select.value = state.month;
}

function renderIntro(facebook) {
  const stamp = facebook
    ? `Facebook data last updated ${facebookStamp(facebook)}`
    : state.facebook?.status === "missing"
      ? "No Facebook snapshot is saved for this month yet."
      : "Facebook snapshot could not be read.";
  return el("section", { class: "uploads-intro" }, [
    el("h2", { text: "Real Tennessee Facebook" }),
    el("p", { text: "Upload a Meta Business Suite CSV, review recent uploads, or restore an earlier snapshot." }),
    el("p", { class: "uploads-stamp", text: stamp }),
  ]);
}

function renderToolbar() {
  const select = el("select", { id: "month", "aria-label": "Month" });
  for (const month of monthOptions(state.month)) {
    select.append(el("option", { value: month, text: longMonth(month) }));
  }
  select.value = state.month;
  select.addEventListener("change", () => {
    state.month = select.value;
    const url = new URL(window.location.href);
    url.searchParams.set("month", state.month);
    history.replaceState(null, "", url);
    load();
  });
  const refresh = el("button", { class: "refresh", type: "button", text: "Refresh" });
  refresh.addEventListener("click", () => load());
  return el("div", { class: "uploads-toolbar" }, [
    el("label", { for: "month" }, ["Month", select]),
    refresh,
  ]);
}

function renderFacebookBanner() {
  const facebook = state.facebook;
  const ready = facebook?.status === "ready";
  const missing = facebook?.status === "missing";
  const stamp = ready
    ? `Facebook last updated: ${facebookStamp(facebook.data)} (manual upload)`
    : missing
      ? `Facebook: no data for ${longMonth(state.month)} yet`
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
  const nodes = [banner];
  if (state.facebookNotice) nodes.push(el("div", { class: "fb-toast", role: "status" }, [state.facebookNotice]));
  if (state.facebookError) nodes.push(el("div", { class: "fb-upload-error", role: "alert" }, [state.facebookError]));
  return el("div", { class: "fb-banner-wrap" }, nodes);
}

function facebookHistoryPanel() {
  const uploads = state.facebookHistory || [];
  const panel = el("section", { class: "fb-history", "aria-label": "Upload history" }, [
    el("div", { class: "fb-history-head" }, [
      el("h2", { text: "Upload history" }),
      el("p", { text: `Recent Meta CSV uploads for ${longMonth(state.month)}. Restore puts that snapshot back in place and recalculates the projection.` }),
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
    body.append("month", state.month);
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
    if (!payload || !payload.month || !payload.summary) {
      state.facebookError = "The upload finished, but the snapshot was missing the expected performance fields.";
      return;
    }
    state.month = payload.month;
    const url = new URL(window.location.href);
    url.searchParams.set("month", state.month);
    history.replaceState(null, "", url);
    const notice = `Updated ${longMonth(payload.month)} — ${formatInt(payload.summary.postCount)} posts, ${formatInt(payload.summary.views)} views`;
    state.facebookNotice = notice;
    await load();
    state.facebookNotice = notice;
  } catch {
    state.facebookError = "The CSV could not be uploaded. Try again in a moment.";
  } finally {
    state.facebookUploading = false;
    if (state.facebook?.status !== "auth") renderPage();
  }
}

async function restoreFacebookUpload(upload) {
  if (!upload?.key || state.facebookRestoring || state.facebookUploading) return;
  state.facebookRestoring = upload.key;
  state.facebookError = "";
  state.facebookNotice = "";
  renderPage();
  try {
    const month = upload.month || state.month;
    const response = await fetch("/create/api/facebook-restore", {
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
    const notice = `Restored ${facebookHistoryStamp(upload.uploadedAt)} — ${formatInt(payload.summary?.postCount)} posts, ${formatInt(payload.summary?.views)} views`;
    state.facebookNotice = notice;
    await load();
    state.facebookNotice = notice;
  } catch {
    state.facebookError = "That upload could not be restored. Try again in a moment.";
  } finally {
    state.facebookRestoring = "";
    if (state.facebook?.status !== "auth") renderPage();
  }
}

function facebookStamp(snapshot) {
  if (snapshot?.lastUpdatedDisplay) return snapshot.lastUpdatedDisplay;
  return facebookHistoryStamp(snapshot?.lastUpdated || snapshot?.updatedAt);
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

function monthFromLocation() {
  const value = new URL(window.location.href).searchParams.get("month") || "";
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : "";
}

function chicagoMonth(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return `${year}-${month}`;
}

function monthOptions(selected) {
  const months = [];
  const now = chicagoMonth(new Date());
  let cursor = selected && selected < now ? selected : now;
  for (let i = 0; i < 18; i += 1) {
    months.push(cursor);
    cursor = previousMonth(cursor);
  }
  if (selected && !months.includes(selected)) months.unshift(selected);
  return months;
}

function previousMonth(month) {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  if (index === 1) return `${year - 1}-12`;
  return `${year}-${String(index - 1).padStart(2, "0")}`;
}

function longMonth(month) {
  const date = new Date(`${month}-01T12:00:00Z`);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

function formatInt(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(Number(value) || 0));
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}
