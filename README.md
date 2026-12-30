<div align="center">
  <img src="web/lia.svg" width="104" alt="Lia mascot">
  <h1>Lia</h1>
  <p><strong>See what your agents built and what still needs you.</strong></p>
  <p>Review pull requests, replay demos and resolve blockers in one local workspace.</p>
  <p>
    <a href="#quick-start"><strong>Quick start</strong></a> ·
    <a href="#connect-your-agents">Connect your agents</a> ·
    <a href="#integrations">Integrations</a> ·
    <a href="#configuration">Configuration</a>
  </p>
  <img src="docs/dashboard.png" width="100%" alt="Lia dashboard showing sample projects, agent results and work that needs attention">
  <p><sub>Sample workspace · Linux · Python · SQLite</sub></p>
</div>

## Pick up where you left off

Start with **Needs attention** to see what’s blocked.
Open a result to check the tests, watch the recording or jump back to the original T3 thread.

| When you want to… | Open | What you’ll find |
| --- | --- | --- |
| Review a change | **Engineering** | PRs grouped by profile and repository, CI checks, Plane tickets and deployment evidence |
| Check an agent’s work | **Demo Studio** | Screenshots, videos, PDFs and Markdown, with a report you can edit and print |
| Understand a tradeoff | **Decision Memory** | Decisions, rationale and approaches that already failed |
| Compare experiments | **Research Lab** | Run histories, metrics, datasets and Colab notebooks |
| Protect your workstation | **Machine Guardian** | Live RAM, swap, disk, GPU and agent memory readings |
| Track costs | **AI Spending** | Estimated model costs alongside logged cloud and experiment charges |

Press <kbd>?</kbd> for shortcuts or <kbd>Ctrl</kbd> + <kbd>K</kbd> (<kbd>⌘</kbd> + <kbd>K</kbd> on Mac) to find a page, record or action.
Use <kbd>/</kbd> to filter the current list, <kbd>J</kbd> and <kbd>K</kbd> to move between rows, and <kbd>Enter</kbd> to open one.
Press <kbd>A</kbd> on a pull request or ticket to ask Lia about it.
Each tab remembers its filters and grouping until you reset it or reload.

## Quick start

Use a Linux desktop with a systemd user session, Python 3.10+, `curl`, `xdg-open` and a modern browser.

```bash
git clone https://github.com/chogerlate/lia.git
cd lia
./install.sh
lia
```

Open **Lia** from the app menu or visit [127.0.0.1:8765](http://127.0.0.1:8765) while the service is running.
If your shell can’t find the launcher, run `~/.local/bin/lia`.

## Ask Lia

Open **Ask Lia** in the header to chat without leaving the workspace.
Try “Show open PRs” or “Draft a decision for TASK-42 to retry uploads once.”
Select the suggested view or review the draft and save it in Lia.
Chat cannot run shell commands on your behalf or change GitHub or Plane records.

The optional composer uses the local `codex` CLI signed in with [ChatGPT](https://developers.openai.com/codex/auth).
Run `codex login status` to check your sign-in.
It uses your ChatGPT allowance and refuses API-key sessions.
Lia starts a read-only, ephemeral Codex process for each message, with one request at a time.

The tab remembers up to 20 exchanges.
Each request sends your message and up to four recent exchanges, capped at 1,200 characters per message.
**Add current view** includes up to 3,000 characters of page text.
Opening chat from a PR, ticket or agent result preselects that view.
Review, edit or remove the excerpt before sending.
Use **New chat** to clear the conversation.

## Connect your agents

From the checkout, run `python3 connect_agents.py` to add one short instruction and a completion hook to existing Codex, Claude Code and Gemini CLI configuration folders.
Start a new session and review the Lia command in `/hooks` if Codex asks you to trust it.
The hooks pick up labeled lines such as `Tests:` and `Blocker:` in the final response.
They ignore unlabeled conversation and never import the transcript.
Attach files explicitly through the CLI or MCP tool.
Use a Plane ticket key as the project and the full GitHub PR URL to link the result to both views.
Run `python3 connect_agents.py --remove` to remove Lia’s additions.

Try a local sample with this README attached for preview.

```bash
lia-submit --project TASK-42 --summary "Fixed the sign-in redirect" \
  --tests "12 passed" --blocker "Needs a mobile review" --file README.md
```

Refresh Lia and open **Demo Studio → Agent results**.
Select the result to inspect its evidence, resolve the blocker or draft a report.
Agent test results start as **Reported** so you can verify them independently.
The first page includes the latest 100 results and any older unresolved blockers.

<details>
<summary><strong>Use MCP or another CLI client</strong></summary>

Register `lia-submit --mcp` as a stdio server named `lia` in your client.
It exposes one write-only tool, `submit`, which returns a short receipt.
For scripts, pipe the same JSON object to `lia-submit` without flags.

| Field | Where it goes |
| --- | --- |
| `summary` | Command center and agent history |
| `agent`, `project`, `pr` | Attribution, project or Plane ticket key, GitHub PR URL |
| `tests`, `blocker` | Engineering verification and Needs attention |
| `decision`, `failed`, `experiment` | Decision Memory and Research Lab |
| `files` | Previewable copies in Demo Studio |

Only `summary` is required.
Send up to 12 owned files totaling 128 MiB per result using `files` or repeated `--file` flags.
Point the MCP server at your project directory for workspace files, or place them in `~/.local/share/orbit/inbox/`.
Identical submissions on the same UTC date share a receipt.
Lia stores one copy of identical evidence per file extension.
Keep secrets and full logs out of submissions.

</details>

## Integrations

| Source | What Lia reads |
| --- | --- |
| **T3 Code** | Unarchived user threads, latest run status and linked PR snapshots from the local v2 index |
| **GitHub** | Up to 40 recently updated PRs you authored per signed-in `gh` profile |
| **Plane** | Up to 100 recently updated tickets, linked by ticket key in the PR title or branch |
| **Research** | Local run files, notebook and dataset names, plus a TSV decision log |
| **Usage** | T3’s local v23 cache, Codex samples and model rates |

GitHub and Plane access is read-only.
While Lia is open, remote sources normally refresh every five minutes and machine readings every five seconds.
Check **Connections** for sync errors.
Usage estimates can miss unpriced or unsampled activity and may differ from invoices.

## Configuration

<details>
<summary><strong>Accounts, projects and evidence folders</strong></summary>

Save only the settings you need in `~/.config/orbit/config.json`, then run `systemctl --user restart orbit`.
Omit `github_profiles` to use the active GitHub CLI account.
Keep tokens outside the file.
Plane uses a Herdr secret named `plane/<herdr_profile>` or `PLANE_API_KEY` in the service environment.

```json
{
  "name": "Local",
  "github_profiles": ["your-github-login"],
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

Run and painted image paths are relative to the research checkout.
Each run directory contains `config.json` and `history.json`.
Lia also looks for `notebooks/*colab.ipynb`, `data/*.ply` and `docs/current-focus.md`.
Colab links target the repository’s `main` branch.

</details>

<details>
<summary><strong>Media previews and local conversion</strong></summary>

Choose **Demo Studio → Open file** for a one-time preview.
Use <kbd>←</kbd> and <kbd>→</kbd> to browse files and <kbd>Esc</kbd> to return.

| Type | Supported formats |
| --- | --- |
| Images | PNG, JPEG, GIF, WebP, AVIF, BMP, TIFF |
| Video | MP4, M4V, WebM, MOV, MKV, AVI, OGV |
| Documents | PDF, Markdown and plain text |

Install Poppler’s `pdfinfo` and `pdftoppm`, FFmpeg, Bubblewrap and `prlimit` for PDF pages and media conversion.
Conversion runs without network access and requires unprivileged user namespaces.
Markdown uses bundled markdown-it with raw HTML and external images disabled.
Text and Markdown previews are limited to 1 MiB.

The browser opens supported local images, video and text directly.
Selected PDFs and files needing conversion go to the loopback service, up to 128 MiB each.
GitHub previews fetch same-repository blob and raw links from the PR description on demand with the same size limit.
Temporary copies are pruned to 256 MiB and one hour on writes and removed when the installed service stops.

</details>

<details>
<summary><strong>Local storage, privacy and resource limits</strong></summary>

Lia keeps the original `orbit.service`, command aliases and storage paths so existing installs retain their data.
Run `./install.sh` to update or `systemctl --user stop orbit` to stop the service.

Records and submitted files live unencrypted in `~/.local/share/orbit/orbit.db` and `~/.local/share/orbit/evidence/`.
The loopback server checks the connecting Linux user, host and write origin.
Other processes running as your user can access Lia.
Review screenshots for sensitive data before exporting a PDF.

Use `lia-guard COMMAND [ARG...]` to run a new job and its children in a systemd scope with no swap and at most 2 GiB of RAM.
The cap falls with available memory and the launcher refuses to start under severe pressure.
Exceeding the cap can terminate the job.
Existing T3 jobs keep their own shared limits.
GPU readings depend on Linux DRM exposing `gpu_busy_percent`.

</details>

## Code layout

| Area | Where to make changes |
| --- | --- |
| Startup, HTTP routes and request checks | `orbit.py` |
| SQLite records and edit validation | `lia/storage.py` |
| Source adapters, refresh and cost estimates | `lia/sources.py`, `lia/sync.py`, `lia/usage.py` |
| Agent submissions | `agents.py` handles CLI arguments and `lia/submissions.py` saves results |
| Agent connections | `connect_agents.py`, `lia/agent_hooks.py`, `lia/agent_mcp.py` |
| Chat and file previews | `lia/chat.py`, `lia/chat.md`, `lia/artifacts.py` |
| Browser components and styles | `web/` |
| Python and browser tests | `tests/` |

Run checks from the repository root.
The installed service runs a separate copy of Lia.
Run `./install.sh` and reload the page to see local changes.

<details>
<summary><strong>Development checks</strong></summary>

```bash
python3 -m unittest
uvx ruff check . guard
node --check web/app.js
node --check web/artifacts.js
node --check web/agents.js
node --check web/chat.js
bash -n install.sh
```

With Playwright available to Node, run `node tests/test_agents.cjs` for the isolated agent workflow and `node tests/test_views.cjs` against a running instance.
For a disposable instance, set `ORBIT_PORT` to a free port and `ORBIT_DATA` to a private temporary directory before starting `python3 orbit.py`.

</details>
