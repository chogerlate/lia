// Run against a local Lia server with Playwright available to Node.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const page = await browser.newPage();
    const pr = (profile, repo) => ({
      profile,
      repo,
      number: 1,
      url: "https://github.com/" + repo + "/pull/1",
      title: "Test preview",
      state: "open",
      ticket: "TASK-7",
      artifacts: Array.from({ length: 7 }, (_, i) => ({
        id: profile + i,
        name: "check-" + i + ".md",
      })),
      preview: "<b>Plain text only</b>",
      updated: "2026-01-01",
    });
    await page.route("**/api/state", (route) =>
      route.fulfill({
        json: {
          items: [],
          sync: {},
          loading: [],
          profile: { name: "Lia" },
          machine: { ram: [0, 1], swap: [0, 1], gpu: [0, 100], disk: [0, 1] },
          github: [pr("work", "org/service"), pr("personal", "me/app")],
          plane: [
            { ticket: "TASK-7", title: "Check a change", state: "Todo", preview: "Ticket context" },
          ],
        },
      }),
    );
    await page.route("**/artifact/*", (route) =>
      route.fulfill({
        contentType: "text/plain",
        body: "# Review\n\n**ready**\n\n<script>no()</script>\n\n[bad](javascript:alert(1)) ![hidden](https://example.com/pixel.png)",
      }),
    );
    await page.goto("http://127.0.0.1:" + (process.env.ORBIT_PORT || 8765));
    const toggle = page.getByRole("button", { name: "Toggle navigation" });
    const rail = page.locator("#rail");
    await rail.locator(".brand").waitFor();
    assert.equal(await rail.getByText("Lia", { exact: true }).count(), 1);
    assert.equal(await rail.locator(".avatar, .dot").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Quick add" }).count(), 1);
    await toggle.click();
    assert.equal(await rail.locator(".brand .name").isVisible(), false);
    await page.locator('#bar [data-act="search"]').click();
    await page.locator('#result [data-act="new:"]').click();
    assert.equal(await page.locator("#dialog-title").innerText(), "Quick add");
    await page.keyboard.press("Escape");
    await toggle.click();
    await page.setViewportSize({ width: 390, height: 440 });
    await toggle.click();
    assert.equal(await page.locator('[data-act="search"]:visible').count(), 1);
    const footer = await rail.getByRole("button", { name: "Connections" }).boundingBox();
    assert.ok(footer.y + footer.height <= 440);
    await rail.getByRole("button", { name: "Close navigation" }).click();
    assert.equal(await rail.isVisible(), false);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('nav [data-act="go:engineering"]').click();
    assert.equal(await page.locator(".bucket").count(), 2);
    await page.getByLabel("Filter by Profile").selectOption("work");
    await page.getByLabel("Search pull requests").fill("service #1");
    await page.locator("#rows .work").click();
    assert.match(await page.locator("dialog .work-detail").innerText(), /@work.*org\/service/);
    assert.equal(await page.locator("dialog .prose").textContent(), "<b>Plain text only</b>");
    await page.locator("dialog .work").click();
    assert.equal(await page.locator("dialog .prose").textContent(), "Ticket context");
    assert.equal(await page.locator("#modal .files .row").count(), 14);
    await page.locator("#modal .files .row").first().click();
    assert.equal(await page.locator("#viewer .document strong").textContent(), "ready");
    assert.equal(await page.locator("#viewer .document :is(script, img, a)").count(), 0);
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#file-title").textContent(), "check-1.md");
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#modal").isVisible());
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    assert.equal(await page.locator(".bucket").count(), 2);
    await page.locator('nav [data-act="go:report"]').click();
    await page.getByRole("button", { name: "Artifacts", exact: true }).click();
    await page.getByLabel("Filter by Profile").selectOption("work");
    await page.locator("#rows .row").first().click();
    assert.equal(await page.locator("#viewer .sequence span").textContent(), "1 / 7");
    await page.keyboard.press("Escape");
    await page.unroute("**/artifact/*");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Open file" }).click();
    await (
      await chooser
    ).setFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes") });
    assert.equal(await page.locator("#file-title").textContent(), "notes.md");
    assert.equal(await page.locator("#viewer .document h1").textContent(), "Notes");
  } finally {
    await browser.close();
  }
})();
