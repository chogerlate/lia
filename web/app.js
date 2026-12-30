"use strict";
const $ = (s) => document.querySelector(s);
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const icon = (id, cls = "") =>
  `<svg aria-hidden="true" class="${cls}"><use href="/icons.svg#${id}"/></svg>`;
const action = (act, html, cls = "text", label = "") =>
  `<button type="button" data-act="${esc(act)}" class="${cls}" ${label ? 'aria-label="' + esc(label) + '" title="' + esc(label) + '"' : ""}>${html}</button>`;
const link = (url, html, cls = "text") =>
  /^(https?:\/\/|t3-thread:\/\/)/i.test(url)
    ? `<a href="${esc(url)}" class="${cls}" target="_blank" rel="noopener noreferrer">${html}</a>`
    : html;
const count = (n) => `<span class="count">${n}</span>`;
const tile = (id, tone = "") => `<span class="tile ${tone}">${icon(id)}</span>`;
const label = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const date = (t) =>
  new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const today = (n = 0) => {
  let d = new Date();
  d.setDate(d.getDate() - n);
  return d.toLocaleDateString("sv-SE");
};
const money = (x) => x.toLocaleString("en-US", { style: "currency", currency: "USD" });
const gib = (x) => (x == null ? "N/A" : (x / 2 ** 30).toFixed(1) + " GB");
const pct = ([u, t]) => (u == null || !t ? null : Math.round((u / t) * 100));
const ago = (t) => {
  const n = Math.floor((Date.now() - new Date(t)) / 60000);
  return n < 1
    ? "Just now"
    : n < 60
      ? n + "m ago"
      : n < 1440
        ? Math.floor(n / 60) + "h ago"
        : Math.floor(n / 1440) + "d ago";
};
const pages = {
  home: ["Overview", "layout-dashboard"],
  projects: ["Projects", "folder-kanban"],
  guard: ["Machine Guardian", "shield-check"],
  engineering: ["Engineering", "git-pull-request"],
  research: ["Research Lab", "flask-conical"],
  decision: ["Decision Memory", "brain-circuit"],
  report: ["Demo Studio", "presentation"],
  expense: ["AI Spending", "wallet"],
  settings: ["Connections", "plug"],
  attention: ["Needs attention", "bell"],
};
const kinds = {
  project: ["Project", "projects"],
  experiment: ["Experiment", "research"],
  decision: ["Decision", "decision"],
  verification: ["Verification", "engineering"],
  report: ["Report", "report"],
  expense: ["Expense", "expense"],
};
const modal = $("#modal");
let data,
  page = "home",
  filter = "",
  timer,
  notice,
  prList,
  groups,
  alerts,
  costs,
  reportImages = [],
  reportId;
const items = (k) => data.items.filter((x) => x.kind === k);
const api = async (path, body) => {
  const r = await fetch(
    "/api/" + path,
    body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {},
  );
  if (!r.ok)
    throw Error(
      r.status === 400
        ? await r.json()
        : r.status === 413
          ? "Report exceeds 12 MB"
          : "Orbit could not complete this request (" + r.status + ").",
    );
  return r.json();
};
function warn(e) {
  const target = modal.open ? $("#modal .err") : $("#toast");
  target.textContent = e.message || e;
  target.classList.add("show");
  clearTimeout(notice);
  notice = setTimeout(() => target.classList.remove("show"), 3600);
}
function pill(s) {
  const tone = /success|passing|active|verified|ready|complete|running|approved|done/i.test(s)
    ? "good"
    : /error|fail|blocked|urgent|interrupted/i.test(s)
      ? "bad"
      : /review|pending|waiting|paused|draft/i.test(s)
        ? "warn"
        : /open|progress|merged/i.test(s)
          ? "info"
          : "";
  return `<span class="pill ${tone}"><i></i>${esc(label(s || "Unknown"))}</span>`;
}
const more = (p, title = "View all") => action("go:" + p, title + icon("arrow-right"));
const card = (title, body, extra = "", cls = "") =>
  `<section class="card ${cls}"><div class="cardhead"><h2>${title}</h2>${extra}</div>${body}</section>`;
const pad = (html) => `<div class="pad">${html}</div>`;
const prose = (text) => `<p class="prose">${esc(text)}</p>`;
const empty = (s) => pad(prose(s));
function row(act, badge, title, desc, status = "", arrow = true) {
  const content =
    badge +
    `<div class="main"><strong class="ell">${esc(title)}</strong><small class="ell">${esc(desc)}</small></div>` +
    status +
    (arrow ? icon("chevron-right", "end") : "");
  return act ? action(act, content, "row", title) : '<div class="row">' + content + "</div>";
}
function prepare() {
  const machine = data.machine;
  const byUrl = new Map(
    [...(data.projects?.prs || []), ...(data.github || [])].map((p) => [p.url.toLowerCase(), p]),
  );
  prList = [...byUrl.values()].sort((a, b) => new Date(b.updated) - new Date(a.updated));
  groups = Object.entries(data.projects?.projects || {}).sort(([a], [b]) => a.localeCompare(b));
  costs = [
    ...(data.usage?.rows || []),
    ...data.items
      .filter((i) => ["experiment", "expense"].includes(i.kind) && i.amount)
      .map((i) => ({ ...i, agent: i.agent || "Experiment", amount: Number(i.amount) })),
  ];
  alerts = [];
  const add = (...args) => alerts.push(args);
  for (const item of data.items) {
    if (["Blocked", "Pending", "Needs review", "Failed"].includes(item.status))
      add(
        "edit:" + item.id,
        "circle-alert",
        "rose",
        item.title,
        item.status + " · " + kinds[item.kind][0],
      );
  }
  const failed = prList.filter(
    (p) => ["open", "draft"].includes(p.state) && ["failure", "failing", "error"].includes(p.ci),
  );
  if (failed.length)
    add(
      "pr:" + prList.indexOf(failed[0]),
      "circle-x",
      "rose",
      "CI failed on " + failed.length + " pull request" + (failed.length === 1 ? "" : "s"),
      "#" + failed[0].number + " · " + clean(failed[0].title),
    );
  for (const [key, name, limit] of [
    ["ram", "Memory", 85],
    ["swap", "Swap", 60],
    ["disk", "Disk", 80],
  ]) {
    const v = machine[key];
    if (pct(v) >= limit)
      add(
        "go:guard",
        key === "disk" ? "hard-drive" : "triangle-alert",
        "orange",
        name + " usage at " + pct(v) + "%",
        gib(v[1] - v[0]) + " available · Machine Guardian",
      );
  }
  const reviews = (data.plane || []).filter((x) => x.mine && /review|blocked/i.test(x.state));
  if (reviews.length)
    add(
      "go:engineering:Plane",
      "layers",
      "",
      reviews.length + " Plane items in review or blocked",
      reviews[0].ticket + " · " + reviews[0].state,
    );
  const open = prList.filter((p) => p.state === "open");
  if (open.length)
    add(
      "go:engineering:Active",
      "git-pull-request",
      "",
      open.length + " open pull request" + (open.length === 1 ? "" : "s"),
      "GitHub · " +
        open
          .slice(0, 3)
          .map((p) => "#" + p.number)
          .join(", "),
    );
  for (const [name, v] of Object.entries(data.sync))
    if (v.error) add("go:settings", "plug", "rose", label(name) + " sync failed", "Review connection");
}
function navigation() {
  const nav = (p) =>
    action(
      "go:" + p,
      icon(pages[p][1]) + '<span class="name">' + pages[p][0] + "</span>",
      page === p ? "selected" : "",
      pages[p][0],
    );
  const search = action("search", icon("search"), "icon", "Search workspace (Ctrl K)");
  const def = Object.keys(kinds).find((k) => kinds[k][1] === page);
  const shortcuts = groups
    .map(([name], i) =>
      action(
        "group:" + i,
        icon(
          name === data.profile.research_name
            ? "landmark"
            : name !== "Personal workspace" && name !== data.profile.research_name
              ? "layers"
              : "folder",
        ) +
          "<span class='name ell'>" +
          esc(name) +
          "</span>",
        "shortcut",
        name,
      ),
    )
    .join("");
  $("#rail").innerHTML =
    `<div class="brand"><img src="/orbit.svg" alt=""><span class="name">Orbit</span><div class="push tools">${search}${action("new:", icon("square-pen"), "icon compose", "Quick add")}</div></div>
 <nav>${["home", "projects", "guard"].map(nav).join("")}<div class="navtitle">Workspace</div>${["engineering", "research", "decision", "report", "expense"].map(nav).join("")}${shortcuts ? '<div class="navtitle">Projects</div>' + shortcuts : ""}</nav>
 ${nav("settings")}<div class="profile"><span class="avatar">${esc((data.profile.name || "Local")[0])}</span><div class="name">${esc(data.profile.name || "Local")}</div><i class="dot"></i></div>`;
  $("#bar").innerHTML =
    action("menu", icon("panel-left"), "icon", "Toggle navigation") +
    '<span class="muted wide">Workspace</span>' +
    icon("chevron-right", "sep wide") +
    pages[page][0] +
    '<div class="tools"><div class="mobile">' +
    search +
    "</div>" +
    action("refresh", icon("refresh-cw"), "icon wide", "Refresh sources") +
    action(
      "go:attention",
      icon("bell"),
      "icon " + (alerts.length ? "notify" : ""),
      "Needs attention, " + alerts.length,
    ) +
    action(
      "new:" + (def || ""),
      icon("plus") +
        '<span class="wide">' +
        (def ? "Add " + kinds[def][0].toLowerCase() : "Quick add") +
        "</span>",
      "primary",
      "Quick add",
    ) +
    "</div>";
  $("#bar button").setAttribute(
    "aria-expanded",
    innerWidth <= 1000
      ? document.body.classList.contains("open")
      : !document.body.classList.contains("compact"),
  );
}
function machinePanel() {
  return `<section class="guard">
 <div class="flex"><h2 class="label">${icon("shield-check")}Machine Guardian</h2><span class="live"><i class="dot"></i>Live</span><div class="push">${page === "home" ? more("guard", "View details") : ""}</div></div>
 <div class="metrics">${metrics()}</div></section>`;
}
function metrics() {
  return [
    ["ram", "Memory", "memory-stick", "#838de8"],
    ["swap", "Swap", "refresh-cw", "#e2af59"],
    ["disk", "Disk", "hard-drive", "#67bfa9"],
    ["gpu", "GPU", "gpu", "#8d95a2"],
  ]
    .map(([key, name, img, c]) => {
      const m = data.machine[key],
        v = pct(m);
      return `<div class="metric"><div class="label">${icon(img)}${name}</div><div class="value">${v == null ? "N/A" : v + "%"} <span>${key === "gpu" ? "utilization" : gib(m[0]).replace(" GB", "") + " / " + gib(m[1])}</span></div><div class="track"><div style="width:${v || 0}%;background:${c}"></div></div></div>`;
    })
    .join("");
}
function guardian() {
  const m = data.machine,
    [used, high, max, swap] = m.agents;
  return (
    '<div class="columns">' +
    card(
      "T3 agent limits",
      pad(
        prose(
          "All T3 agents share this system memory budget. Linux slows them at the soft limit and can stop processes at the hard limit.",
        ),
      ) +
        [
          ["Agent memory", used],
          ["Soft limit", high],
          ["Hard limit", max],
          ["Agent swap", swap],
          ["GPU memory", m.vram[0]],
        ]
          .map(([n, v]) =>
            row(
              "",
              tile("gauge", "slate"),
              n,
              n === "GPU memory" ? "Of " + gib(m.vram[1]) + " · AMD graphics" : "T3 agent group",
              gib(v),
              false,
            ),
          )
          .join(""),
      pill(max ? "Active" : "Unavailable"),
    ) +
    card(
      "Guard a local job",
      pad(
        prose(
          "Prefix a command with orbit-guard. It reserves 2 GB for other work, caps the job at 2 GB and blocks swap. It refuses to start under memory or disk pressure.",
        ) +
          "<code>orbit-guard python3 train.py</code><br>" +
          prose(
            "Use Colab for training that needs more memory. Jobs started outside this launcher keep their existing limits.",
          ),
      ),
    ) +
    "</div>"
  );
}
function projectList(short = false) {
  const rows = groups
    .map(([name, threads], i) => {
      let x =
        name !== "Personal workspace" && name !== data.profile.research_name
          ? ["layers", ""]
          : name === data.profile.research_name
            ? ["landmark", "teal"]
            : ["folder", "orange"];
      const active = threads.filter((t) => t.status === "running").length;
      const complete = threads.filter((t) => t.status === "completed").length;
      const summary = short
        ? threads[0].title
        : complete + " of " + threads.length + " latest runs completed · " + ago(threads[0].updated);
      return row(
        "group:" + i,
        tile(...x),
        name,
        summary,
        pill(active ? active + " running" : threads.length + " threads"),
      );
    })
    .concat(items("project").map(record));
  return card(
    "Active projects " + count(rows.length),
    rows.slice(0, short ? 3 : undefined).join("") || empty("Add a project to start tracking your work."),
    short ? more("projects") : "",
  );
}
function attention(short = false) {
  return card(
    "Needs attention " + count(alerts.length),
    alerts
      .slice(0, short ? 3 : undefined)
      .map(([a, i, c, t, d]) => row(a, tile(i, c), t, d))
      .join("") || empty("No current alerts."),
    short ? more("attention") : "",
    "attention",
  );
}
const clean = (t) => t.replace(/^[\w-]+(?:\(.*?\))?!?:\s*/, "").replace(/^\[[A-Z0-9]+-\d+\]\s*/, "");
const record = (x) =>
  row(
    "edit:" + x.id,
    tile(pages[kinds[x.kind][1]][1], "sky"),
    x.title,
    [x.progress ? x.progress + "%" : null, x.next, x.project, x.dataset, x.agent, x.date, x.notes]
      .filter(Boolean)
      .join(" · "),
    x.kind === "expense" ? money(Number(x.amount)) : pill(x.status || "Saved"),
  );
const activePR = (p) => ["open", "draft"].includes(p.state);
function prContext(p) {
  return [p.profile ? "@" + p.profile : "T3 snapshot", p.repo, "#" + p.number]
    .filter(Boolean)
    .join("  /  ");
}
function workRow(act, context, title, snippet, meta, status) {
  return action(
    act,
    `<span class="work-head"><span class="context">${esc(context)}</span>${status}</span>
    <strong>${esc(title)}</strong>
    ${snippet ? '<span class="snippet">' + esc(snippet) + "</span>" : ""}
    <small>${esc(meta)}</small>`,
    "row work",
  );
}
function prRow(p) {
  return workRow(
    "pr:" + prList.indexOf(p),
    prContext(p),
    label(clean(p.title)) || p.title,
    p.preview,
    [p.ticket, label(p.state || "unknown"), ago(p.updated)].filter(Boolean).join(" · "),
    pill(p.ci ? "CI " + p.ci : "No checks"),
  );
}
function ticketRow(t) {
  return workRow(
    "ticket:" + t.ticket,
    t.ticket,
    t.title,
    t.preview,
    [label(t.priority || "none") + " priority", t.mine ? "Assigned to you" : "", ago(t.updated)]
      .filter(Boolean)
      .join(" · "),
    pill(t.state),
  );
}
function home() {
  const prs = prList.filter(activePR);
  return (
    machinePanel() +
    '<div class="columns"><div class="stack">' +
    projectList(true) +
    card(
      "Pull requests " + count(prs.length),
      prs.slice(0, 5).map(prRow).join("") || empty("No open pull requests in the latest sync."),
      more("engineering"),
    ) +
    '</div><div class="stack">' +
    attention(true) +
    card(
      "Plane tickets",
      (data.plane || []).slice(0, 3).map(ticketRow).join("") || empty("No tickets synced."),
      more("engineering:Plane"),
    ) +
    chart(true) +
    "</div></div>"
  );
}
function chart(short = false) {
  const days = Array.from({ length: 7 }, (_, i) => today(6 - i));
  const sums = days.map((d) => costs.filter((x) => x.date === d).reduce((s, x) => s + x.amount, 0));
  const max = Math.max(0.01, ...sums);
  return card(
    "AI spending",
    pad(
      '<div class="amount">' +
        money(sums.reduce((a, b) => a + b, 0)) +
        '</div><small>Last 7 days · Estimated USD</small><div class="chart">' +
        sums
          .map(
            (v, i) =>
              `<div title="${days[i]} · ${money(v)}" aria-label="${days[i]} ${money(v)}"><b style="height:${(v / max) * 100}%"></b><small>${new Date(days[i] + "T12:00").toLocaleDateString("en-US", { weekday: "short" })}</small></div>`,
          )
          .join("") +
        "</div>",
    ),
    short ? more("expense", "Details") : "",
  );
}
function tabs(names) {
  if (!names.includes(filter)) filter = names[0];
  return (
    '<div class="tags">' +
    names.map((n) => action("filter:" + n, n, n === filter ? "on" : "")).join("") +
    "</div>"
  );
}
const ticketLink = (t) =>
  link(
    "https://app.plane.so/" + data.profile.workspace + "/browse/" + t + "/",
    esc(t) + icon("arrow-up-right"),
  );
function engineering() {
  let bar = tabs(["Active", "All PRs", "Plane", "Verification"]);
  const issues = data.plane || [];
  if (filter === "Plane")
    return (
      bar +
      card(
        "Latest Plane tickets " + count(issues.length),
        issues.map(ticketRow).join("") || empty("No Plane tickets synced."),
        link(
          data.profile.project_id
            ? `https://app.plane.so/${data.profile.workspace}/projects/${data.profile.project_id}/issues/`
            : "https://app.plane.so/",
          "Open Plane " + icon("arrow-up-right"),
        ),
      )
    );
  if (filter === "Verification")
    return (
      bar +
      card(
        "Deployment checks",
        items("verification").map(record).join("") ||
          empty("Open a pull request to log its deployment and test evidence."),
      )
    );
  const ps = prList.filter((p) => filter !== "Active" || activePR(p));
  return (
    bar +
    card(
      "Pull requests " + count(ps.length),
      ps.map(prRow).join("") || empty("No pull requests in this view."),
    )
  );
}
function research() {
  const r = data.research || {},
    bar = tabs(["Experiments", "Colab", "Datasets"]);
  if (filter === "Colab")
    return (
      bar +
      card(
        "Colab notebooks",
        (r.notebooks || [])
          .map((n) =>
            row("notebook:" + n, tile("book-open", "orange"), n, "Open in Colab or record a run"),
          )
          .join("") || empty("No local Colab notebooks."),
      )
    );
  if (filter === "Datasets")
    return (
      bar +
      card(
        "Local point clouds",
        (r.datasets || [])
          .map((n) => row("dataset:" + n, tile("database", "teal"), n, "Start an experiment"))
          .join("") + empty((r.painted || 0) + " painted close-ups."),
      )
    );
  return (
    bar +
    '<div class="stack">' +
    card(
      "Experiments",
      items("experiment").map(record).join("") +
        (r.runs || [])
          .map((x, i) =>
            row(
              "run:" + i,
              tile("flask-conical", "teal"),
              x.title,
              x.model + " · " + date(x.updated),
              pill("IoU " + (x.metrics.iou?.toFixed(3) ?? "N/A")),
            ),
          )
          .join("") || empty("Add a first experiment."),
    ) +
    card("Current focus", empty(r.focus || "No local focus file.")) +
    "</div>"
  );
}
function decisions() {
  return (
    '<div class="stack">' +
    card(
      "Your decisions",
      items("decision").map(record).join("") ||
        empty("Capture a decision, its rationale or a failed approach."),
      "",
    ) +
    card(
      "Project decision log",
      (data.research?.decisions || [])
        .map(
          (d) =>
            `<details class="line"><summary>${esc(d.decision)}</summary><small>${esc(d.ts)} · ${esc(d.phase)}</small>${prose([d.why, d.evidence, d.result].join("\n\n"))}</details>`,
        )
        .join("") || empty("No decisions imported."),
    ) +
    "</div>"
  );
}
function expenses() {
  const totals = {},
    start = today(29),
    end = today();
  for (const c of costs)
    if (c.date >= start && c.date <= end) {
      let k = c.agent + " · " + c.title;
      totals[k] = (totals[k] || 0) + c.amount;
    }
  return (
    '<div class="columns"><div class="stack">' +
    chart() +
    card(
      "About these estimates",
      empty(
        "T3 cached token samples at local model rates, plus logged costs. Coverage can be partial. Subscription charges and provider invoices may differ. Excluded models: " +
          (data.usage?.unpriced?.join(", ") || "none") +
          ".",
      ),
    ) +
    '</div><div class="stack">' +
    card(
      "Last 30 days",
      Object.entries(totals)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => row("", tile("bot"), k, "USD", money(v), false))
        .join("") || empty("No costs recorded."),
    ) +
    card(
      "Logged costs",
      items("expense").map(record).join("") ||
        empty("Log cloud infrastructure, agent or experiment costs here."),
    ) +
    "</div></div>"
  );
}
function settings() {
  return card(
    "Data sources",
    Object.entries({
      projects: "T3 projects and linked PRs",
      ...Object.fromEntries(
        Object.keys(data.sync)
          .filter((k) => k === "github" || k.startsWith("github:"))
          .map((k) => [k, "GitHub · " + (k.split(":")[1] || "Active account")]),
      ),
      plane: "Plane · 100 recent tickets",
      research: "Research and decision log",
      usage: "T3 usage and model rates",
    })
      .map(([k, v]) => {
        const x = data.sync[k] || {};
        return row(
          "",
          tile("plug", "slate"),
          v,
          (x.at ? "Last sync " + ago(x.at) : "No sync yet") + (x.error ? " · " + x.error : ""),
          pill(x.error ? "Failed" : data.loading.includes(k) ? "Updating" : "Ready"),
          false,
        );
      })
      .join(""),
  );
}
function evidence(text) {
  return text
    .split(/\n\n+/)
    .map((block) => {
      if (block.startsWith("## ")) return "<h3>" + esc(block.slice(3)) + "</h3>";
      const html = esc(block).replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, (_, name, url) =>
        link(url, name),
      );
      return '<p class="prose">' + html + "</p>";
    })
    .join("");
}
function studio() {
  return (
    '<div class="stack">' +
    card(
      "Reports",
      items("report")
        .map((x) => row("view:" + x.id, tile("presentation"), x.title, x.date + " · " + x.project))
        .join("") ||
        empty("Add your findings, screenshots and test evidence to create a printable report."),
    ) +
    card(
      "Local evidence",
      data.shots.length
        ? pad(
            '<div class="preview">' +
              data.shots.map((src) => `<img alt="Verification screenshot" src="${esc(src)}">`).join("") +
              "</div><br>" +
              action("import", "Use these screenshots and verification notes", "btn"),
          )
        : empty("No local evidence found."),
    ) +
    "</div>"
  );
}
function render() {
  prepare();
  navigation();

  const title = page === "home" ? "Command center" : pages[page][0];
  document.title = title + " · Orbit";
  const sub = {
    home: new Date().toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    }),
    engineering: "Plane tickets, GitHub checks and deployment evidence",
    guard: "Live resource usage and agent limits",
    projects: "Pick up where you left off",
    decision: "Decisions, rationale and failed approaches",
    report: "Build a report from screenshots and test results",
    research: "Experiments, notebooks and datasets",
    expense: "Model estimates and logged infrastructure costs",
    settings: "Read-only integrations · Data stays on this machine",
    attention: "Resource pressure, blockers and reviews",
  };
  const views = {
    home,
    projects: projectList,
    engineering,
    research,
    decision: decisions,
    expense: expenses,
    guard: () => machinePanel() + guardian(),
    report: studio,
    settings,
    attention,
  };
  $("#content").innerHTML =
    `<div class="title"><h1>${title}</h1><div class="sub">${page === "home" ? icon("calendar-days") : ""}${sub[page]}</div></div>` +
    views[page]();
}
async function sync(force = false) {
  clearTimeout(timer);
  const latest = await api(force ? "refresh" : "state", force ? {} : null);
  if (modal.open) {
    modal.addEventListener("close", () => sync().catch(warn), { once: true });
    return;
  }
  data = latest;
  if (!reportId) render();
  if (data.loading.length) timer = setTimeout(() => sync().catch(warn), 900);
  else if (force) warn("Sources refreshed");
}
function go(p, f = "") {
  page = p;
  filter = f;
  reportId = null;
  document.body.classList.remove("open");
  modal.close();
  render();
  window.scrollTo(0, 0);
}
function show(title, body) {
  modal.innerHTML =
    '<div class="cardhead"><h2 id="dialog-title">' +
    esc(title) +
    "</h2>" +
    action("close", icon("x"), "icon", "Close") +
    "</div>" +
    body +
    '<p class="err pad" role="alert"></p>';
  if (!modal.open) modal.showModal();
  else modal.querySelector("[data-act=close]").focus();
  modal.scrollTop = 0;
}
const field = (k, title, type = "text", opts = "") =>
  `<label>${title}${type === "area" ? `<textarea name="${k}" maxlength="30000"></textarea>` : Array.isArray(type) ? `<select name="${k}">${type.map((n) => "<option>" + esc(n) + "</option>").join("")}</select>` : `<input type="${type}" name="${k}" ${opts}>`}</label>`;
async function edit(kind, x = {}) {
  if (!kind)
    return show(
      "Quick add",
      Object.entries(kinds)
        .map(([k, [title, p]]) => row("new:" + k, tile(pages[p][1]), title, pages[p][0]))
        .join(""),
    );
  reportImages = x.id && kind === "report" ? await api("images/" + x.id) : x.images || [];
  const status = (a) => field("status", "Status", a);
  const fields = {
    project:
      status(["Active", "Pending", "Blocked", "Paused", "Completed"]) +
      field("progress", "Progress (%)", "number", 'min="0" max="100"') +
      field("next", "Next step or blocker"),
    experiment:
      field("dataset", "Dataset") +
      field("hypothesis", "Hypothesis", "area") +
      status(["Planned", "Running", "Needs review", "Completed", "Failed"]) +
      field("amount", "Compute cost (USD)", "number", 'min="0" step="0.000001"'),
    decision: status(["Decided", "Pending", "Rejected", "Failed"]) + field("why", "Why", "area"),
    verification:
      field("deploy", "Deployment or environment") +
      status(["Pending", "Verified", "Failed", "Blocked"]),
    report:
      field("evidence", "Test evidence", "area") +
      field("next", "Recommendation") +
      field(
        "files",
        "Screenshots (up to 12)",
        "file",
        'accept="image/png,image/jpeg,image/webp" multiple',
      ) +
      '<div class="preview" id="previews"></div>',
    expense:
      field("agent", "Provider or agent", "text", "required") +
      field("amount", "Amount (USD)", "number", 'min="0" max="999999999" step="0.000001" required'),
  };
  show(
    (x.id ? "Edit " : "Add ") + kinds[kind][0].toLowerCase(),
    `<form class="pad">${field("title", "Title", "text", 'required maxlength="250"')}${kind === "project" ? "" : field("project", "Project or ticket")}${field("date", "Date", "date", "required")}${field("notes", { report: "Executive summary", experiment: "Results", verification: "Test evidence", decision: "Context or failed attempts" }[kind] || "Notes", "area")}${fields[kind]}${kind === "report" ? "" : field("url", kind === "experiment" ? "Colab or results URL" : "Reference URL", "url", 'pattern="https?://.+"')}<div class="actions">${x.id ? action("delete:" + x.id, "Delete", "btn danger") : ""}${action("close", "Cancel", "btn")}<button class="primary">${kind === "report" ? "Generate report" : "Save"}</button></div></form>`,
  );
  const form = $("form");
  for (const [k, v] of Object.entries({ date: today(), ...x }))
    if (form.elements.namedItem(k) && k !== "files") form.elements.namedItem(k).value = v;
  if (kind === "report") preview();
  if (x.url)
    form.elements.url.parentElement.insertAdjacentHTML(
      "afterend",
      link(x.url, "Open reference " + icon("external-link")),
    );
  form.elements.title.focus();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const button = form.querySelector("button.primary");
    button.disabled = true;
    try {
      const record = Object.fromEntries(new FormData(form));
      delete record.files;
      if (x.id) Object.assign(record, { id: String(x.id), version: String(x.version) });
      if (kind === "report") {
        const files = Array.from(form.elements.files.files);
        if (
          files.length + reportImages.length > 12 ||
          files.reduce((s, f) => s + f.size, 0) > 9 * 1024 ** 2
        )
          throw Error("Use up to 12 screenshots totaling less than 9 MB.");
        const images = await Promise.all(files.map(asImage));
        record.images = JSON.stringify([...reportImages, ...images]);
      }
      const id = await api("save", { ...record, kind });
      modal.close();
      await sync();
      go(kinds[kind][1], kind === "verification" ? "Verification" : "");
      if (kind === "report") await view(id);
    } catch (e) {
      warn(e);
    } finally {
      button.disabled = false;
    }
  };
}
function preview() {
  $("#previews").innerHTML = reportImages
    .map((src, i) =>
      action(
        "remove:" + i,
        '<img src="' + esc(src) + '" alt="Screenshot ' + (i + 1) + '">' + icon("x"),
        "iconpic",
        "Remove screenshot " + (i + 1),
      ),
    )
    .join("");
}
function asImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("Image could not be read."));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}
async function view(id) {
  const x = data.items.find((a) => a.id === +id),
    images = await api("images/" + id);
  reportId = id;
  $("#content").innerHTML =
    '<div class="title">' +
    action("go:report", "Back to reports", "btn") +
    '<div class="actions">' +
    action("edit:" + id, "Edit", "btn") +
    action("print", icon("printer") + "Print / PDF", "primary") +
    '</div></div><article class="print card"><small>' +
    esc(x.project) +
    " · " +
    esc(x.date) +
    "</small><h1>" +
    esc(x.title) +
    "</h1>" +
    (x.notes ? "<h2>Executive summary</h2>" + prose(x.notes) : "") +
    "<h2>Test evidence</h2>" +
    evidence(x.evidence) +
    images.map((src, i) => '<img alt="Evidence ' + (i + 1) + '" src="' + esc(src) + '">').join("") +
    (x.next ? "<h2>Recommendation</h2>" + prose(x.next) : "") +
    "</article>";
  window.scrollTo(0, 0);
}
function search() {
  show(
    "Search workspace",
    pad(
      '<input aria-label="Search workspace" placeholder="Search projects, tickets, decisions and runs…" id="query">',
    ) + '<div id="result"></div>',
  );
  const list = [
    ...Object.entries(pages).map(([p, [n]]) => ["go:" + p, n, "Workspace"]),
    ...groups.flatMap(([n, ts], i) => ts.map((t) => ["group:" + i, t.title, n])),
    ...data.items.map((x) => ["edit:" + x.id, x.title, kinds[x.kind][0], x]),
    ...prList.map((p, i) => ["pr:" + i, p.title, prContext(p), p]),
    ...(data.plane || []).map((x) => ["ticket:" + x.ticket, x.title, x.ticket, x]),
    ...(data.research?.decisions || []).map((x, i) => ["decision:" + i, x.decision, x.phase, x]),
    ...(data.research?.runs || []).map((x, i) => ["run:" + i, x.title, x.model]),
  ];
  const input = $("#query");
  input.oninput = () => {
    $("#result").innerHTML =
      list
        .filter((x) => JSON.stringify(x).toLowerCase().includes(input.value.trim().toLowerCase()))
        .slice(0, 40)
        .map(([act, t, s]) => row(act, "", t, s))
        .join("") || empty("No matches.");
  };
  input.oninput();
  input.focus();
}
function project(i) {
  const [name, threads] = groups[i];
  const records = data.items.filter((x) => x.project === name);
  show(
    name,
    threads
      .map((t) =>
        link(
          t.link,
          '<div class="main"><strong>' +
            esc(t.title) +
            "</strong><small>" +
            esc(t.status) +
            " · " +
            ago(t.updated) +
            "</small></div>" +
            icon("arrow-up-right"),
          "row",
        ),
      )
      .join("") +
      records.map(record).join("") +
      pad(action("note:" + i, icon("plus") + "Log decision", "btn")),
  );
}
function pr(i) {
  const p = prList[i],
    issue = data.plane?.find((x) => x.ticket === p.ticket);
  const deployment = p.deploy
    ? [p.deploy.environment, p.deploy.latestStatus?.state].join(" · ")
    : "No deployment reported for the merge commit.";
  const logs = items("verification").filter((x) => x.url === p.url);
  show(
    "Pull request #" + p.number,
    pad(
      '<div class="work-detail"><small class="context">' +
        esc(prContext(p)) +
        "</small><h3>" +
        esc(p.title) +
        "</h3>" +
        '<div class="legend">' +
        pill(p.state) +
        pill("CI " + (p.ci || "unknown")) +
        (p.review ? pill(p.review.toLowerCase().replaceAll("_", " ")) : "") +
        "</div>" +
        prose(
          p.preview == null
            ? "Only the T3 snapshot is available."
            : p.preview || "No description provided.",
        ) +
        (p.head ? "<small>" + esc(p.head) + " → " + esc(p.base) + "</small>" : "") +
        (p.files != null
          ? "<small>" +
            esc(p.files) +
            ' files changed · <span class="teal">+' +
            esc(p.additions) +
            '</span> · <span class="rose">−' +
            esc(p.deletions) +
            "</span></small>"
          : "") +
        "<small>" +
        esc(deployment) +
        "</small></div>" +
        '<div class="legend">' +
        link(p.url, "Open GitHub " + icon("arrow-up-right")) +
        (p.ticket && data.profile.workspace ? ticketLink(p.ticket) : "") +
        "</div>",
    ) +
      (issue ? '<h3 class="section-label">Linked Plane ticket</h3>' + ticketRow(issue) : "") +
      logs.map(record).join("") +
      pad(
        action("verify:" + i, "Log verification", "primary") +
          " " +
          action("proof:" + i, "Create report", "btn"),
      ),
  );
}
async function handle(act) {
  const [a, b, c] = act.split(":"),
    x = data.items.find((x) => x.id === +b);
  switch (a) {
    case "menu":
      document.body.classList.toggle(innerWidth <= 1000 ? "open" : "compact");
      navigation();
      break;
    case "go":
      go(b, c);
      break;
    case "filter":
      filter = b;
      render();
      break;
    case "close":
      modal.close();
      break;
    case "refresh":
      warn("Refreshing sources…");
      await sync(true);
      break;
    case "search":
      search();
      break;
    case "group":
      project(b);
      break;
    case "note":
      await edit("decision", { project: groups[b][0] });
      break;
    case "pr":
      pr(b);
      break;
    case "ticket": {
      const t = data.plane.find((x) => x.ticket === b);
      show(
        b,
        pad(
          '<div class="work-detail"><h3>' +
            esc(t.title) +
            "</h3>" +
            '<div class="legend">' +
            pill(t.state) +
            pill((t.priority || "none") + " priority") +
            (t.mine ? "Assigned to you" : "") +
            "</div>" +
            prose(t.preview || "No description provided.") +
            "<small>Created " +
            date(t.created) +
            " · Updated " +
            date(t.updated) +
            "</small></div><br>" +
            ticketLink(b),
        ) +
          (prList.some((p) => p.ticket === b)
            ? '<h3 class="section-label">Linked pull requests</h3>'
            : "") +
          prList
            .filter((p) => p.ticket === b)
            .map(prRow)
            .join("") +
          items("verification")
            .filter((x) => x.project === b)
            .map(record)
            .join("") +
          pad(action("log:" + b, "Log verification", "btn")),
      );
      break;
    }
    case "log":
      await edit("verification", { title: "Verify " + b, project: b });
      break;
    case "proof": {
      const p = prList[b],
        logs = items("verification").filter((x) => x.url === p.url);
      await edit("report", {
        title: label(clean(p.title)),
        project: p.ticket,
        evidence: [
          "[Pull request #" +
            p.number +
            "](" +
            p.url +
            ") · " +
            p.state +
            " · CI " +
            (p.ci || "unknown"),
          ...logs.map((x) => [x.date, x.deploy, x.status, x.notes].join(" · ")),
        ].join("\n\n"),
      });
      break;
    }
    case "verify": {
      const p = prList[b];
      await edit("verification", {
        title: "Verify #" + p.number + " " + clean(p.title),
        url: p.url,
        project: p.ticket,
      });
      break;
    }
    case "decision": {
      const d = data.research.decisions[b];
      show("Decision", pad(prose([d.decision, d.why, d.evidence, d.result].join("\n\n"))));
      break;
    }
    case "notebook":
      show(
        b,
        pad(
          (data.profile.colab
            ? link(
                `https://colab.research.google.com/github/${data.profile.colab}/blob/main/notebooks/` +
                  encodeURIComponent(b),
                "Open in Colab " + icon("arrow-up-right"),
              ) + "<br><br>"
            : "") + action("colab:" + b, "Log Colab run", "primary"),
        ),
      );
      break;
    case "colab":
      await edit("experiment", {
        title: b,
        project: data.profile.research_name || "Research",
        url: data.profile.colab
          ? `https://colab.research.google.com/github/${data.profile.colab}/blob/main/notebooks/` +
            encodeURIComponent(b)
          : "",
      });
      break;
    case "dataset":
      await edit("experiment", { dataset: b, project: data.profile.research_name || "Research" });
      break;
    case "run": {
      const r = data.research.runs[b];
      show(
        r.title,
        pad(
          prose(
            "Model · " +
              r.model +
              "\nDataset manifest · " +
              r.dataset +
              "\n\n" +
              Object.entries(r.metrics)
                .map(([k, v]) => k + " · " + v)
                .join("\n"),
          ),
        ),
      );
      break;
    }
    case "new":
      await edit(b);
      break;
    case "edit":
      await edit(x.kind, x);
      break;
    case "delete":
      if (confirm("Delete this Orbit record and its attachments?")) {
        await api("delete", { id: x.id, version: x.version });
        modal.close();
        reportId = null;
        await sync();
      }
      break;
    case "remove":
      reportImages.splice(+b, 1);
      preview();
      break;
    case "import":
      await edit("report", {
        title: "Verification report",
        ...data.profile.report,
        evidence: (await api("proof")).replace(/^# .*\n+/, ""),
        images: await Promise.all(
          data.shots.map(async (url) => {
            const r = await fetch(url);
            if (!r.ok) throw Error("Missing screenshot");
            return asImage(await r.blob());
          }),
        ),
      });
      break;
    case "view":
      await view(b);
      break;
    case "print":
      window.print();
      break;
  }
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (el) handle(el.dataset.act).catch(warn);
});
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (!modal.open) search();
  }
  if (e.key === "Escape" && document.body.classList.contains("open")) {
    document.body.classList.remove("open");
    navigation();
  }
});
setInterval(async () => {
  if (document.hidden || !data || modal.open || reportId || !$(".metrics")) return;
  try {
    data.machine = await api("machine");
    if (!$(".metrics")) return;
    $(".metrics").innerHTML = metrics();
    $(".live").innerHTML = '<i class="dot"></i>Live';
    if (page === "guard") $(".columns").outerHTML = guardian();
  } catch {
    const live = $(".live");
    if (live) live.textContent = "Offline";
  }
}, 5000);
setInterval(() => {
  if (
    !document.hidden &&
    !reportId &&
    !modal.open &&
    !$("details[open]") &&
    !document.activeElement.closest("button,a,input")
  )
    sync().catch(warn);
}, 30000);
sync().catch(warn);
