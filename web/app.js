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
const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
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
          : "Lia could not complete this request (" + r.status + ").",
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
  data.submissions ??= [];
  alerts = [];
  const add = (...args) => alerts.push(args);
  for (const run of data.submissions)
    if (run.blocked)
      add("submission:" + run.id, "bot", "rose", run.blocker, run.agent + " · " + run.project);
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
const askButton = () =>
  action("chat", icon("sparkles") + '<span class="wide">Ask Lia</span>', "ask", "Ask Lia");
function navigation() {
  const nav = (p) =>
    action(
      "go:" + p,
      icon(pages[p][1]) + '<span class="name">' + pages[p][0] + "</span>",
      page === p ? "selected" : "",
      pages[p][0],
    );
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
  $("#rail").innerHTML = `
    <div class="brand">
      <img src="/lia.svg" alt=""><span class="name">Lia</span>
      ${action("menu", icon("x"), "icon mobile push", "Close navigation")}
    </div>
    <nav aria-label="Main">
      ${["home", "projects", "guard"].map(nav).join("")}
      <div class="navtitle">Workspace</div>
      ${["engineering", "research", "decision", "report", "expense"].map(nav).join("")}
      ${shortcuts ? '<div class="navtitle">Shortcuts</div>' + shortcuts : ""}
    </nav>
    <div class="rail-footer flex">${nav("settings")}${action("keys", icon("circle-help"), "icon", "Keyboard shortcuts (?)")}</div>`;
  $("#rail .selected")?.setAttribute("aria-current", "page");
  $("#bar").innerHTML =
    action("menu", icon("panel-left"), "icon", "Toggle navigation") +
    '<span class="muted wide">Workspace</span>' +
    icon("chevron-right", "sep wide") +
    '<span class="ell">' + pages[page][0] + '</span>' +
    '<div class="tools">' +
    askButton() +
    action("search", icon("search"), "icon", `Search workspace (${modifier} K)`) +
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
          "Prefix a command with lia-guard. It reserves 2 GB for other work, caps the job at 2 GB and blocks swap. It refuses to start under memory or disk pressure.",
        ) +
          "<code>lia-guard python3 train.py</code><br>" +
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
    .map(([name, threads], i) => ({
      title: name,
      threads,
      i,
      source: "T3",
      topics: threads.map((t) => t.title).join(" "),
      status: threads.some((t) => t.status === "running") ? "Running" : "Idle",
    }))
    .concat(items("project"));
  const draw = (project) => {
    const { title: name, threads, i } = project;
    if (!threads) return record(project);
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
  };
  if (!short)
    return browse(
      "Projects",
      rows,
      draw,
      { Source: (x) => x.source || "Local", Status: (x) => x.status },
      "Source",
      "",
      "Add a project to start tracking your work.",
    );
  return card(
    "Active projects " + count(rows.length),
    rows.slice(0, 3).map(draw).join("") || empty("Add a project to start tracking your work."),
    more("projects"),
  );
}
function attention(short = false) {
  const draw = ([a, i, c, t, d]) => row(a, tile(i, c), t, d);
  if (!short)
    return browse(
      "Needs attention",
      alerts,
      draw,
      {
        Area: ([a]) =>
          a === "go:guard"
            ? "Machine Guardian"
            : a === "go:settings"
              ? "Connections"
              : a.startsWith("submission:")
                ? "Agent results"
                : a.startsWith("edit:")
                  ? "Workspace"
                  : "Engineering",
      },
      "Area",
      "",
      "No current alerts.",
    );
  return card(
    "Needs attention " + count(alerts.length),
    alerts.slice(0, 3).map(draw).join("") || empty("No current alerts."),
    more("attention"),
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
    page === "expense" || x.kind === "expense" ? money(Number(x.amount)) : pill(x.status || "Saved"),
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
    ${meta ? "<small>" + esc(meta) + "</small>" : ""}`,
    "row work",
  );
}
function prRow(p, compact = false) {
  const info = [p.ticket, label(p.state || "unknown"), ago(p.updated)].filter(Boolean).join(" · ");
  return workRow(
    "pr:" + prList.indexOf(p),
    compact ? "#" + p.number + " · " + info : prContext(p),
    label(clean(p.title)) || p.title,
    p.preview,
    compact ? "" : info,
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
function syncNote(source) {
  return Object.keys(data.sync)
    .filter((key) => key.split(":")[0] === source)
    .map((key) => {
      const name = key.includes(":")
        ? "@" + key.split(":")[1]
        : source === "github"
          ? "GitHub"
          : "Plane";
      if (data.loading.includes(key)) return "Syncing " + name + "…";
      return data.sync[key].error ? "Sync failed for " + name + ". Check Connections." : "";
    })
    .filter(Boolean)
    .join(" ");
}
function home() {
  const prs = prList.filter(activePR);
  return (
    machinePanel() +
    '<div class="columns"><div class="stack">' +
    (data.submissions.length
      ? card("Agent results", data.submissions.slice(0, 3).map(runRow).join(""), more("report:Agent results"))
      : "") +
    projectList(true) +
    card(
      "Pull requests " + count(prs.length),
      prs
        .slice(0, 5)
        .map((p) => prRow(p))
        .join("") || empty(syncNote("github") || "No open pull requests in the latest sync."),
      more("engineering:Active"),
    ) +
    '</div><div class="stack">' +
    attention(true) +
    card(
      "Plane tickets",
      (data.plane || []).slice(0, 3).map(ticketRow).join("") ||
        empty(syncNote("plane") || "No tickets synced."),
      more("engineering:Plane"),
    ) +
    chart(true) +
    "</div></div>"
  );
}
function chart(short = false, entries = costs) {
  const days = Array.from({ length: 7 }, (_, i) => today(6 - i));
  const sums = days.map((d) => entries.filter((x) => x.date === d).reduce((s, x) => s + x.amount, 0));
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
const listStates = new Map();
let drawResults, resultGroups;

function browse(
  title,
  rows,
  draw,
  fields = {},
  group = "",
  extra = "",
  emptyText = "No items yet.",
  summary = null,
) {
  const key = listKey();
  if (!listStates.has(key))
    listStates.set(key, { query: "", group, selected: {}, closed: new Set(), expanded: new Set() });
  const state = listStates.get(key);
  const names = Object.keys(fields);
  const facet = (x, k) => String(fields[k](x) || "Unknown");
  const options = (values, chosen) =>
    values
      .map((v) => `<option value="${esc(v)}" ${chosen === v ? "selected" : ""}>${esc(v)}</option>`)
      .join("");
  const selects = names
    .map((k) => {
      const values = [...new Set(rows.map((x) => facet(x, k)))].sort();
      if (!values.includes(state.selected[k])) delete state.selected[k];
      if (k === "Profile + repo" || values.length < 2) return "";
      return `<select aria-label="Filter by ${k}" data-field="${k}"><option value="">${k} · All</option>${options(values, state.selected[k])}</select>`;
    })
    .join("");
  const grouping = names.length
    ? `<label class="group-by">Group by<select aria-label="Group by" data-field="group"><option value="">None</option>${options(names, state.group)}</select></label>`
    : "";
  drawResults = () => {
    const terms = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = rows.filter((x) => {
      if (!Object.entries(state.selected).every(([k, v]) => facet(x, k) === v)) return false;
      if (!terms.length) return true;
      const text = [
        ...(typeof x === "string" ? [x] : Object.values(x)),
        ...names.map((k) => facet(x, k)),
        x.number ? "#" + x.number : "",
      ]
        .join(" ")
        .toLowerCase();
      return terms.every((t) => text.includes(t));
    });
    resultGroups = state.group
      ? Map.groupBy(filtered, (x) => facet(x, state.group))
      : new Map([["", filtered]]);
    const countText =
      filtered.length === rows.length ? rows.length : filtered.length + " of " + rows.length;
    let body;
    if (!filtered.length)
      body = empty(rows.length ? "No matches. Try another search or reset the filters." : emptyText);
    else if (!state.group) body = filtered.map(draw).join("");
    else
      body = Array.from(
        resultGroups,
        ([name, entries]) => {
          const id = state.group + "/" + name;
          const open = terms.length || !state.closed.has(id);
          const limit =
            state.expanded.has(id) || terms.length
              ? entries.length
              : state.group === "Profile + repo"
                ? 3
                : 5;
          const more =
            entries.length > limit
              ? action("expand", "Show " + (entries.length - limit) + " more", "text expand")
              : "";
          return `<details class="bucket" data-key="${esc(id)}" ${open ? "open" : ""}><summary>${esc(name)} ${count(entries.length)}</summary>${entries.slice(0, limit).map(draw).join("")}${more}</details>`;
        },
      ).join("");
    return (
      (summary ? summary(filtered) : "") +
      card(title + ' <span role="status">' + count(countText) + "</span>", body, extra, "results")
    );
  };
  return `<div class="list-tools">
    <div class="find">${icon("search")}<input type="search" data-field="query" placeholder="Search ${esc(title.toLowerCase())}" aria-label="Search ${esc(title.toLowerCase())}" value="${esc(state.query)}"></div>
    ${selects}${grouping}${action("reset", "Reset", "text")}</div><div id="rows">${drawResults()}</div>`;
}
function listKey() {
  return page + "/" + filter;
}
function currentList() {
  return listStates.get(listKey());
}
$("#content").addEventListener("input", (e) => {
  const field = e.target.dataset.field;
  if (!field) return;
  const state = currentList(),
    value = e.target.value;
  if (field === "query" || field === "group") state[field] = value;
  else if (value) state.selected[field] = value;
  else delete state.selected[field];
  $("#rows").innerHTML = drawResults();
});
$("#content").addEventListener(
  "toggle",
  (e) => {
    if (!e.target.matches(".bucket") || !e.target.isConnected) return;
    const { closed, query } = currentList();
    if (query.trim()) return;
    if (e.target.open) closed.delete(e.target.dataset.key);
    else closed.add(e.target.dataset.key);
  },
  true,
);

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
  const bar = tabs(["All PRs", "Active", "Plane", "Verification"]);
  if (filter === "Plane")
    return (
      bar +
      browse(
        "Plane tickets",
        data.plane || [],
        ticketRow,
        {
          Status: (t) => t.state,
          Priority: (t) => label(t.priority || "none"),
          Assignment: (t) => (t.mine ? "Mine" : "Others or unassigned"),
        },
        "Status",
        link(
          data.profile.project_id
            ? `https://app.plane.so/${data.profile.workspace}/projects/${data.profile.project_id}/issues/`
            : "https://app.plane.so/",
          "Open Plane " + icon("arrow-up-right"),
        ),
        syncNote("plane") || "No Plane tickets synced.",
      )
    );
  if (filter === "Verification")
    return (
      bar +
      browse(
        "Deployment checks",
        items("verification"),
        record,
        {
          Status: (x) => x.status,
          Project: (x) => x.project,
          Environment: (x) => x.deploy,
          Source: (x) => x.agent || "Manual",
        },
        "Status",
        "",
        "Open a pull request to log its deployment and test evidence.",
      )
    );
  const ps = filter === "Active" ? prList.filter(activePR) : prList;
  const note = syncNote("github");
  return (
    bar +
    browse(
      "Pull requests",
      ps,
      (p) => prRow(p, currentList().group === "Profile + repo"),
      {
        "Profile + repo": (p) =>
          [p.profile ? "@" + p.profile : "T3 snapshot", p.repo].filter(Boolean).join("  /  "),
        Profile: (p) => p.profile || "T3 snapshot",
        Repository: (p) => p.repo,
        Status: (p) => label(p.state || "unknown"),
        CI: (p) => label(p.ci || "No checks"),
      },
      "Profile + repo",
      note && ps.length ? '<span class="muted" role="status">' + esc(note) + "</span>" : "",
      note || "No pull requests in this view.",
    )
  );
}
function research() {
  const r = data.research || {},
    bar = tabs(["Experiments", "Colab", "Datasets"]);
  if (filter === "Colab")
    return (
      bar +
      browse(
        "Colab notebooks",
        r.notebooks || [],
        (n) => row("notebook:" + n, tile("book-open", "orange"), n, "Open in Colab or record a run"),
        {},
        "",
        "",
        "No local Colab notebooks.",
      )
    );
  if (filter === "Datasets")
    return (
      bar +
      browse(
        "Local point clouds",
        r.datasets || [],
        (n) => row("dataset:" + n, tile("database", "teal"), n, "Start an experiment"),
        {},
        "",
        count((r.painted || 0) + " painted close-ups"),
        "No local point clouds.",
      )
    );
  const runs = r.runs || [];
  return (
    '<div class="stack"><div>' +
    bar +
    browse(
      "Experiments",
      [...items("experiment"), ...runs],
      (x) =>
        x.id
          ? record(x)
          : row(
              "run:" + runs.indexOf(x),
              tile("flask-conical", "teal"),
              x.title,
              x.model + " · " + date(x.updated),
              pill("IoU " + (x.metrics.iou?.toFixed(3) ?? "N/A")),
            ),
      {
        Source: (x) => x.agent || (x.id ? "Logged" : "Local runs"),
        Status: (x) => x.status || "Recorded",
        Dataset: (x) => x.dataset,
      },
      "Source",
      "",
      "Add a first experiment.",
    ) +
    "</div>" +
    card("Current focus", empty(r.focus || "No local focus file.")) +
    "</div>"
  );
}
function decisions() {
  return browse(
    "Decisions",
    [...items("decision"), ...(data.research?.decisions || [])],
    (d) =>
      d.id
        ? record(d)
        : `<details class="line"><summary>${esc(d.decision)}</summary><small>${esc(d.ts)} · ${esc(d.phase)}</small>${prose([d.why, d.evidence, d.result].join("\n\n"))}</details>`,
    {
      Source: (d) => d.agent || (d.id ? "Your decisions" : "Project decision log"),
      Project: (d) => d.project || "Imported",
      Status: (d) => d.status || "Imported",
      Phase: (d) => d.phase || "Local",
    },
    "Source",
    "",
    "Capture a decision, its rationale or a failed approach.",
  );
}
function expenses() {
  const start = today(29),
    end = today();
  const totals = new Map();
  for (const c of costs) {
    if (c.id) continue;
    if (c.date < start || c.date > end) continue;
    const key = c.agent + " · " + c.title;
    if (!totals.has(key)) totals.set(key, { title: c.title, agent: c.agent, amount: 0, charges: [] });
    const entry = totals.get(key);
    entry.amount += c.amount;
    entry.charges.push(c);
  }
  const rows = [...totals.values()]
    .sort((a, b) => b.amount - a.amount)
    .concat(costs.filter((c) => c.id));
  return browse(
    "Spending",
    rows,
    (x) =>
      x.id
        ? record(x)
        : row("", tile("bot"), x.agent + " · " + x.title, "Last 30 days · USD", money(x.amount), false),
    {
      Source: (x) => (x.id ? "Logged costs" : "Model estimates"),
      Provider: (x) => x.agent,
      Project: (x) => x.project || "Unassigned",
    },
    "Source",
    "",
    "No costs recorded.",
    (selected) =>
      '<div class="columns">' +
      chart(
        false,
        selected.flatMap((x) => x.charges || [x]),
      ) +
      card(
        "About these estimates",
        empty(
          "The chart shows the last 7 days for the current filters. Model totals cover 30 days. Logged costs are listed individually. T3 usage samples may be incomplete and differ from invoices. Excluded models: " +
            (data.usage?.unpriced?.join(", ") || "none") +
            ".",
        ),
      ) +
      "</div>",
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
  const bar =
    '<div class="studio-tools">' +
    tabs(["Reports", "Artifacts", "Agent results"]) +
    action("open-file", icon("folder") + "Open file", "btn") +
    "</div>";
  if (filter === "Agent results") return bar + agentRuns();
  if (filter === "Artifacts") return bar + library();
  return (
    bar +
    '<div class="stack"><div>' +
    browse(
      "Reports",
      items("report"),
      (x) => row("view:" + x.id, tile("presentation"), x.title, x.date + " · " + x.project),
      { Project: (x) => x.project, Month: (x) => x.date?.slice(0, 7) },
      "",
      "",
      "Add your findings, screenshots and test evidence to create a printable report.",
    ) +
    "</div>" +
    card(
      "Local evidence",
      data.shots?.length
        ? pad(
            '<div class="preview">' +
              data.shots
                .map((src, i) => screenshot(src, "Verification screenshot " + (i + 1)))
                .join("") +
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
  document.title = title + " · Lia";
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
    report: "Review artifacts and build reports from test evidence",
    research: "Experiments, notebooks and datasets",
    expense: "Model estimates and logged infrastructure costs",
    settings: "Read-only integrations · Local storage",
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
  if (modal.open || viewer.open) {
    (modal.open ? modal : viewer).addEventListener("close", () => sync().catch(warn), {
      once: true,
    });
    return;
  }
  data = latest;
  if (!reportId) {
    const input = document.activeElement.matches(".find input") ? document.activeElement : null;
    render();
    if (input && $(".find input")) {
      $(".find input").focus({ preventScroll: true });
      $(".find input").setSelectionRange(input.selectionStart, input.selectionEnd);
    }
  }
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
  if ($("#modal .work-detail")) $("#modal [data-act=close]").insertAdjacentHTML("beforebegin", askButton());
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
      status(["Pending", "Verified", "Failed", "Blocked", "Reported"]),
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
      if (x.agent && kind !== "expense") record.agent = x.agent;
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
    images.map((src, i) => screenshot(src, "Evidence " + (i + 1))).join("") +
    (x.next ? "<h2>Recommendation</h2>" + prose(x.next) : "") +
    "</article>";
  window.scrollTo(0, 0);
}
function search() {
  show(
    "Search workspace",
    pad(
      '<input id="query" role="combobox" aria-label="Search workspace" aria-expanded="true" aria-controls="result" aria-autocomplete="list" autocomplete="off" placeholder="Search actions, projects, PRs and tickets…">',
    ) +
      '<div id="result" role="listbox" aria-label="Workspace results"></div>' +
      '<div class="key-hints"><kbd>↑</kbd><kbd>↓</kbd> Move <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close</div>',
  );
  const list = [
    ["new:", "Quick add", "Action"],
    ["chat", "Ask Lia", "Action"],
    ["keys", "Keyboard shortcuts", "Help"],
    ["open-file", "Open file", "Action"],
    ["go:engineering:Plane", "Plane tickets", "Engineering"],
    ["go:report:Artifacts", "Artifacts", "Demo Studio"],
    ["go:report:Agent results", "Agent results", "Demo Studio"],
    ...Object.entries(pages).map(([p, [n]]) => ["go:" + p, n, "Workspace"]),
    ...groups.flatMap(([n, ts], i) => ts.map((t) => ["group:" + i, t.title, n])),
    ...data.submissions.map((r) => ["submission:" + r.id, r.summary, r.agent, r]),
    ...data.items.map((x) => ["edit:" + x.id, x.title, kinds[x.kind][0], x]),
    ...(data.research?.notebooks || []).map((n) => ["notebook:" + n, n, "Colab"]),
    ...(data.research?.datasets || []).map((n) => ["dataset:" + n, n, "Dataset"]),
    ...prList.map((p, i) => ["pr:" + i, p.title, prContext(p), p]),
    ...(data.plane || []).map((x) => ["ticket:" + x.ticket, x.title, x.ticket, x]),
    ...(data.research?.decisions || []).map((x, i) => ["decision:" + i, x.decision, x.phase, x]),
    ...(data.research?.runs || []).map((x, i) => ["run:" + i, x.title, x.model]),
  ];
  const input = $("#query"), results = $("#result");
  const index = list.map(([act, title, detail, extra]) => ({
    act, title, detail,
    text: JSON.stringify([title, detail, extra]).toLowerCase(),
  }));
  function select(option, scroll = true) {
    results.querySelector('[aria-selected="true"]')?.setAttribute("aria-selected", "false");
    if (!option) return input.removeAttribute("aria-activedescendant");
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    if (scroll) option.scrollIntoView({ block: "nearest" });
  }
  input.oninput = () => {
    const terms = input.value.trim().toLowerCase().split(/\s+/);
    const matches = index.filter((x) => terms.every((term) => x.text.includes(term))).slice(0, 40);
    results.innerHTML = matches.map(({ act, title, detail }, i) =>
      `<div id="match-${i}" class="row" role="option" aria-selected="false" data-act="${esc(act)}">
        <div class="main"><strong class="ell">${esc(title)}</strong><small class="ell">${esc(detail)}</small></div>
        ${icon("chevron-right", "end")}</div>`,
    ).join("") || '<div class="pad" role="status">No matches.</div>';
    results.scrollTop = 0;
    select(results.querySelector('[role="option"]'));
  };
  input.onkeydown = (e) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const current = results.querySelector('[aria-selected="true"]');
    if (!current || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "ArrowDown") select(current.nextElementSibling || results.firstElementChild);
    if (e.key === "ArrowUp") select(current.previousElementSibling || results.lastElementChild);
    if (e.key === "Enter" && !e.repeat) current.click();
  };
  results.onpointermove = (e) => {
    const option = e.target.closest('[role="option"]');
    if (option && option.getAttribute("aria-selected") !== "true") select(option, false);
  };
  results.onmousedown = (e) => e.preventDefault();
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
      data.submissions
        .filter((r) => r.project === name || (r.thread && threads.some((t) => t.link.endsWith("/" + r.thread))))
        .map(runRow).join("") +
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
      attachments([p]) +
      relatedRuns([p]).map(runRow).join("") +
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
    case "chat":
      if ($("#query")) modal.close();
      openChat();
      break;
    case "submission":
      submission(data.submissions.find((r) => r.id === +b));
      break;
    case "draft":
      await draftReport(data.submissions.find((r) => r.id === +b));
      break;
    case "resolve":
      await api("resolve", { id: +b });
      modal.close();
      await sync();
      break;
    case "older": {
      const results = await api("runs/" + data.older);
      const seen = new Set(data.submissions.map((r) => r.id));
      data.submissions.push(...results.submissions.filter((r) => !seen.has(r.id)));
      data.older = results.older;
      data.expandedHistory = true;
      render();
      break;
    }
    case "open-file":
      modal.close();
      picker.click();
      break;
    case "menu":
      document.body.classList.toggle(innerWidth <= 1000 ? "open" : "compact");
      navigation();
      $(".open #rail .mobile, #bar [data-act=menu]").focus({ preventScroll: true });
      break;
    case "go":
      go(b, c);
      break;
    case "reset":
      listStates.delete(listKey());
      render();
      $(".find input").focus();
      break;
    case "filter":
      filter = b;
      render();
      $(".tags .on")?.focus({ preventScroll: true });
      break;
    case "close":
      modal.close();
      break;
    case "refresh":
      warn("Refreshing sources…");
      await sync(true);
      break;
    case "keys":
      showShortcuts();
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
      const linked = prList.filter((p) => p.ticket === b);
      const runs = relatedRuns(linked, b);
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
          attachments(linked, runs) +
          runs.map(runRow).join("") +
          (linked.length ? '<h3 class="section-label">Linked pull requests</h3>' : "") +
          linked.map((p) => prRow(p)).join("") +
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
      if (confirm("Delete this Lia record and its attachments?")) {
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
  if (el?.matches('[data-act^="artifact:"], .screenshot')) return openArtifact(el);
  if (el?.dataset.act === "expand") {
    const group = el.closest(".bucket");
    const index = [...$("#rows").querySelectorAll(".bucket")].indexOf(group);
    const next = group.querySelectorAll(":scope > .row, :scope > details").length;
    currentList().expanded.add(group.dataset.key);
    $("#rows").innerHTML = drawResults();
    const added = $("#rows")
      .querySelectorAll(".bucket")
      [index]?.querySelectorAll(":scope > .row, :scope > details > summary")[next];
    added?.focus({ preventScroll: true });
    return;
  }
  if (el) handle(el.dataset.act).catch(warn);
});
function showShortcuts() {
  const section = (title, bindings) =>
    `<section class="bindings"><h3>${title}</h3>` +
    bindings.map(([name, ...keys]) =>
      `<div class="flex"><span>${name}</span>${keys.map((key) => `<kbd>${key}</kbd>`).join("")}</div>`,
    ).join("") + "</section>";
  show(
    "Keyboard shortcuts",
    section("Workspace", [
      ["Search and run actions", modifier, "K"],
      ["Filter this list", "/"],
      ["Ask Lia", "A"],
      ["Quick add", "C"],
      ["Toggle navigation", "["],
      ["Show shortcuts", "?"],
    ]) +
    section("Review", [
      ["Next / previous row", "J", "K"],
      ["Open selection", "Enter"],
      ["Switch tabs or files", "←", "→"],
      ["Clear filter or close", "Esc"],
    ]) +
    section("Writing", [
      ["Save form", modifier, "Enter"],
      ["Send message", "Enter"],
      ["New line in chat", "Shift", "Enter"],
    ]),
  );
}

const rowTarget = "button.row, a.row, .line > summary, .expand";
function moveRow(direction) {
  const root = modal.open ? modal : $("#rows") || $("#content");
  const rows = [...root.querySelectorAll(rowTarget)].filter(
    (row) => !row.closest(".bucket:not([open])") && row.getClientRects().length,
  );
  const current = rows.indexOf(document.activeElement);
  const start = direction > 0 ? 0 : rows.length - 1;
  rows[current < 0 ? start : current + direction]?.focus();
}

document.addEventListener("keydown", (e) => {
  if (!data || e.defaultPrevented || e.isComposing || e.altKey || viewer.open || $("#chat").open) return;
  const key = e.key.toLowerCase();
  const target = e.target;
  if (e.ctrlKey || e.metaKey) {
    if (e.shiftKey || (e.ctrlKey && e.metaKey)) return;
    if (key === "k" && (!modal.open || $("#query"))) {
      e.preventDefault();
      if (!e.repeat) modal.open ? modal.close() : search();
    } else if (key === "enter" && modal.open && $("#modal form")) {
      e.preventDefault();
      if (!e.repeat) $("#modal form button.primary").click();
    }
    return;
  }
  if (e.shiftKey && key !== "?") return;
  if (target.matches(".find input")) {
    if (key === "escape") {
      e.preventDefault();
      if (!target.value) return target.blur();
      target.value = "";
      target.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (key === "arrowdown" || key === "enter") {
      e.preventDefault();
      moveRow(1);
    }
    return;
  }
  if (target.isContentEditable || target.closest("input, textarea, select, video, form")) return;
  if (!modal.open && document.body.classList.contains("open")) {
    if (key === "escape" || key === "[") $("#bar [data-act=menu]").click();
    return;
  }
  if (target.matches(".tags button") && (key === "arrowleft" || key === "arrowright")) {
    e.preventDefault();
    const next = key === "arrowright" ? target.nextElementSibling : target.previousElementSibling;
    next?.click();
    return;
  }
  if (key === "j" || key === "k" ||
      (target.matches(rowTarget) && (key === "arrowup" || key === "arrowdown"))) {
    e.preventDefault();
    moveRow(key === "j" || key === "arrowdown" ? 1 : -1);
    return;
  }
  if (e.repeat) return;
  if (key === "a") {
    e.preventDefault();
    return $(modal.open ? "#modal .ask" : "#bar .ask")?.click();
  }
  if (modal.open) return;
  if (key === "/") {
    e.preventDefault();
    const input = $(".find input");
    if (!input) return search();
    input.focus();
    input.select();
  }
  if (key === "c") {
    e.preventDefault();
    $("#bar .primary").click();
  }
  if (key === "[") $("#bar [data-act=menu]").click();
  if (key === "?") showShortcuts();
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
    !(page === "report" && data?.expandedHistory) &&
    !modal.open &&
    !viewer.open &&
    !$("details.line[open]") &&
    !document.activeElement.closest("button,a,input,select,summary")
  )
    sync().catch(warn);
}, 30000);
sync().catch(warn);
