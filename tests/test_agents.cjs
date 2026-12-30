// Use a disposable database and disabled source adapters, even on an installed machine.
const { strict: assert } = require("node:assert");
const { execFileSync, spawn } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { once } = require("node:events");
const { chromium } = require("playwright");

(async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-test-"));
  const env = { ...process.env, ORBIT_DATA: dir, T3CODE_THREAD_ID: "example" };
  const server = spawn(
    "python3",
    [
      "-c",
      `
import orbit
orbit.storage.init()
orbit.sync.refresh=lambda *args: None
orbit.sync.CACHE["projects"]={"projects":{"Demo":[{"title":"Example","link":"t3-thread://v2/local/example","updated":"2026-01-01","status":"completed"}]}}
orbit.sync.CACHE["plane"]=[{"ticket":"TASK-7","title":"Check login","state":"Todo"}]
server=orbit.ThreadingHTTPServer(("127.0.0.1",0),orbit.Handler)
orbit.PORT=server.server_port
orbit.HOST="127.0.0.1:"+str(orbit.PORT)
print(orbit.HOST,flush=True)
server.serve_forever()
`,
    ],
    { env, stdio: ["ignore", "pipe", "inherit"] },
  );
  let browser;
  try {
    const [host] = await once(server.stdout, "data");
    const md = join(dir, "check.md"),
      png = join(dir, "screen.png");
    writeFileSync(md, "# Login tested");
    writeFileSync(
      png,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    execFileSync("./agents.py", [], {
      env,
      input: JSON.stringify({
        agent: "Example",
        summary: "Review login",
        project: "TASK-7",
        tests: "12 passed",
        decision: "Cache results",
        failed: "Old approach",
        experiment: "Latency fell",
        blocker: "Needs review",
        files: [md, png],
      }),
    });
    browser = await chromium.launch({ executablePath: process.env.CHROME });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://" + host.toString().trim());
    const click = (act) =>
      page
        .locator('[data-act="' + act + '"]')
        .first()
        .click();
    await click("submission:1");
    assert.ok(await page.getByText("Resume in T3").isVisible());
    await page.locator('#modal [data-act="ticket:TASK-7"]').click();
    await page.locator("#modal .files .row").first().click();
    assert.equal(await page.locator("#viewer article h1").innerText(), "Login tested");
    await page.keyboard.press("Escape");
    await page.locator('#modal [data-act="submission:1"]').click();
    await click("draft:1");
    await page.locator("#previews img").waitFor();
    assert.match(await page.locator("textarea[name=evidence]").inputValue(), /12 passed/);
    await page.locator("textarea[name=evidence]").press("Control+Enter");
    await page.locator(".print .screenshot").waitFor();
    await click("go:report");
    await click("filter:Agent results");
    await click("submission:1");
    await click("resolve:1");
    await page.locator("#modal").waitFor({ state: "hidden" });
    await click("filter:Artifacts");
    await page.getByLabel("Search artifacts").fill("TASK-7");
    assert.equal(await page.locator("#rows .row").count(), 2);
    const state = await (
      await page.request.get("http://" + host.toString().trim() + "/api/state")
    ).json();
    assert.equal(state.submissions[0].blocked, false);
    assert.deepEqual(state.items.map((r) => r.kind).sort(), [
      "decision",
      "decision",
      "experiment",
      "report",
      "verification",
    ]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
})();
