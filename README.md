# Orbit

Orbit is a local Linux dashboard for project activity, machine health, engineering, research, decisions, reports and AI spending.
It uses Python 3, SQLite and a browser.

## Installation

Run `./install.sh` to install or update this Linux user’s app menu entry, local systemd service and `orbit-guard` command.
Open Orbit from the app menu or use `orbit` in a terminal.
The launcher starts the service after login when needed.
Stop it with `systemctl --user stop orbit`.
The server listens on http://127.0.0.1:8765 and checks the connecting Linux user, host and write origin.
Other processes running as this user have access.
Local records and screenshots live in `~/.local/share/orbit/orbit.db`.
They are private to your account and unencrypted.
Reinstalling preserves this database.

## Finding work

Engineering groups pull requests by GitHub profile and repository.
Open a PR to preview the description, branch, review, checks, change counts and linked Plane ticket.
Select the linked ticket or PR to move between previews without leaving Orbit.
The lists show excerpts from the last sync.
T3-only snapshots may lack descriptions and profile data.

Search within a list, combine filters, or change Group by to split the results into collapsible sections.
Each tab remembers its filters until you reset it or reload the page.
Use Ctrl+K to search across the workspace.

## Reviewing artifacts

Choose **Demo Studio > Open file** for a one-time preview, or **Artifacts** to search and group local evidence and GitHub files.
PR previews and their linked Plane tickets show supported GitHub file links from the PR description.
Use the arrow keys to move between files and Escape to return.
Select screenshots in a report to enlarge them.

- Images include PNG, JPEG, GIF, WebP, AVIF, BMP and TIFF.
- Video includes MP4, M4V, WebM, MOV, MKV, AVI and OGV.
  Browser playback supports seeking and falls back to local FFmpeg conversion if decoding fails.
- PDFs render one page at a time with Poppler.
- Markdown uses the bundled markdown-it 15.3.0 with raw HTML and external image loading disabled.
  Markdown and plain text previews are limited to 1 MiB.

Install `pdfinfo`, `pdftoppm`, `ffmpeg`, `bwrap` and `prlimit` for local conversion.
Conversion runs in a Linux sandbox without network access and requires unprivileged user namespaces.
The file picker reads supported images, videos and text directly in your browser.
Selected PDFs and files needing conversion go to the loopback service, up to 128 MiB each.
GitHub downloads have the same limit and use the PR profile for same-repository GitHub blob and raw links only.
Private GitHub files are fetched on demand.
Temporary copies use a private directory, pruned to 256 MiB and one hour on writes and removed when the installed service stops.
Add file paths to `media_files` to keep them listed between sessions.

## Sources

- The project list uses unarchived user threads in the T3 v2 project index.
  Select a project to resume a thread or save a decision.
  Completion counts describe the latest runs, not the project's overall completion.
- GitHub reads up to 40 recently updated authored PRs per profile, including checks and merge-commit deployments.
  Set `github_profiles` to an array of signed-in GitHub.com usernames in the local config to sync accounts independently.
  If omitted, Orbit uses the active gh account.
  T3 supplies additional linked PR snapshots.
  Deployment requires a GitHub deployment record or a manually logged verification.
- Plane reads 100 recently updated tickets and their states through a configured Herdr profile or the PLANE_API_KEY environment variable.
  PR titles and branches connect tickets by ticket number.
  Both integrations are read-only.
- Research Lab reads run histories, point cloud names and notebook filenames from the local research checkout.
  Colab links target main and require access to that repository.
  Record remote progress and results with Log Colab run.
- Decision Memory reads a configured TSV decision log and saved decisions.
  Use Ctrl+K to search.
- Demo Studio can import local evidence or build a report from a PR.
  Review screenshots for sensitive data before using Print / PDF.
- Spending uses the local T3 v23 cache, Codex samples and model rates.
  Estimates can omit unsampled, unpriced or newer usage and differ from invoices.
  Enter cloud and experiment charges once to avoid double counting.

The UI refreshes machine readings every five seconds while visible.
Opening the workspace triggers read-only background refreshes of stale data, normally every five minutes for remote sources.
The Connections page shows sync failures.

## Optional local configuration

Save the settings you need in `~/.config/orbit/config.json` and restart with `systemctl --user restart orbit`.
Keep tokens outside this file.
Plane accepts a Herdr secret named `plane/<herdr_profile>` or an API key in the service environment.

```json
{
  "name": "Local",
  "workspace": "example",
  "project_id": "your-plane-project-id",
  "prefix": "TASK",
  "assignee": "your-plane-member-id",
  "herdr_profile": "example",
  "research": "~/Projects/research",
  "research_name": "Research",
  "colab": "owner/repository",
  "runs": "runs",
  "painted": "painted",
  "decisions": "~/Projects/decisions.tsv",
  "screenshots": "~/Pictures/evidence",
  "proof": "~/Documents/verification.md",
  "media_files": ["~/Documents/report.pdf", "~/Videos/demo.mp4"]
}
```

Paths for runs and painted images are relative to the research directory.
Each run directory contains `config.json` and `history.json`.
Orbit also looks for `notebooks/*colab.ipynb`, `data/*.ply` and `docs/current-focus.md` there.
Omit unused settings to leave optional imports empty.

## Memory limits

Run `orbit-guard COMMAND [ARG...]` to place a new job and its children in a separate systemd scope with no swap and a 2 GiB maximum.
The launcher reduces this cap when headroom is limited and refuses to start under severe pressure.
Exceeding the cap can terminate the job.
Existing T3 jobs keep their own shared limits.
Orbit displays the first GPU exporting gpu_busy_percent via Linux DRM.

## Checks

Run `python3 -m unittest`, `uvx ruff check *.py guard`, `node --check web/app.js`, `node --check web/artifacts.js` and `bash -n install.sh`.
For a disposable local instance, set ORBIT_PORT to a free port and ORBIT_DATA to a private temporary folder before running `python3 orbit.py`.

With Playwright available to Node and Orbit running, `node test_views.cjs` checks list filters, linked previews and artifact navigation using synthetic data.
