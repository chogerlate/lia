"use strict";

const outcomes = {
  tests: "Test results",
  decision: "Decision",
  failed: "Failed approach",
  experiment: "Experiment",
  blocker: "Blocker",
};

function runRow(run) {
  return row(
    "submission:" + run.id,
    tile("bot"),
    run.summary,
    [run.agent, run.project, ago(run.created)].join(" · "),
    run.blocked ? pill("Blocked") : run.files.length ? count(run.files.length + " files") : "",
  );
}

function agentRuns() {
  return (
    browse(
      "Agent results",
      data.submissions,
      runRow,
      {
        Agent: (r) => r.agent,
        Project: (r) => r.project,
        Status: (r) => (r.blocked ? "Blocked" : r.blocker ? "Resolved" : "Reported"),
      },
      "",
      "",
      "Results submitted by your agents will appear here.",
    ) + (data.older ? action("older", "Load older results", "btn") : "")
  );
}

function runFiles(runs) {
  return runs.flatMap((r) =>
    r.files.map((f) => ({
      ...f,
      source: r.agent + " · " + r.project,
      title: r.summary,
      profile: r.agent,
      repo: r.pr?.split("/").slice(3, 5).join("/") || "Local",
    })),
  );
}

function relatedRuns(prs, project) {
  return data.submissions.filter(
    (r) =>
      (project && r.project === project) ||
      (r.pr && prs.some((p) => p.url.toLowerCase() === r.pr.toLowerCase())),
  );
}

function submission(run) {
  const thread =
    run.thread &&
    groups.flatMap(([, threads]) => threads).find((t) => t.link.endsWith("/" + run.thread));
  const prIndex = run.pr
    ? prList.findIndex((p) => p.url.toLowerCase() === run.pr.toLowerCase())
    : -1;
  show(
    "Agent result",
    pad(
      '<div class="work-detail"><small class="context">' +
        esc([run.agent, run.project, date(run.created)].join(" · ")) +
        "</small><h3>" +
        esc(run.summary) +
        "</h3>" +
        Object.entries(outcomes)
          .filter(([key]) => run[key])
          .map(
            ([key, title]) =>
              "<strong>" +
              (key === "blocker" && !run.blocked ? "Resolved blocker" : title) +
              "</strong>" +
              prose(run[key]),
          )
          .join("") +
        '<div class="legend">' +
        (thread ? link(thread.link, "Resume in T3 " + icon("arrow-up-right")) : "") +
        (prIndex >= 0
          ? action("pr:" + prIndex, "View pull request")
          : run.pr
            ? link(run.pr, "Open GitHub " + icon("arrow-up-right"))
            : "") +
        (data.plane?.some((t) => t.ticket === run.project)
          ? action("ticket:" + run.project, esc(run.project))
          : "") +
        "</div></div>",
    ) +
      attachments([], [run]) +
      pad(
        '<div class="actions">' +
          (run.blocked ? action("resolve:" + run.id, "Resolve blocker", "btn") : "") +
          action("draft:" + run.id, "Create report", "primary") +
          "</div>",
      ),
  );
}

async function draftReport(run) {
  const images = [];
  let bytes = 0;
  for (const file of run.files.filter((f) => /\.(png|webp|jpe?g)$/i.test(f.name))) {
    const response = await fetch("/artifact/" + file.id);
    if (!response.ok) throw Error("Could not read " + file.name);
    bytes += Number(response.headers.get("Content-Length"));
    if (bytes > 9 * 1024 ** 2)
      throw Error("Over 9 MB of screenshots. Add selected images to a new report.");
    images.push(await asImage(await response.blob()));
  }
  await edit("report", {
    title: run.summary,
    project: run.project,
    images,
    evidence: [
      run.pr,
      ...Object.entries(outcomes)
        .filter(([k]) => run[k])
        .map(([k, title]) => "## " + title + "\n\n" + run[k]),
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
}
