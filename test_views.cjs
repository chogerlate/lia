// Run against a local Orbit server with Playwright available to Node.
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
      preview: "<b>Plain text only</b>",
      updated: "2026-01-01",
    });
    await page.route("**/api/state", (route) =>
      route.fulfill({
        json: {
          items: [],
          sync: {},
          loading: [],
          profile: {},
          machine: { ram: [0, 1], swap: [0, 1], gpu: [0, 100], disk: [0, 1] },
          github: [pr("work", "org/service"), pr("personal", "me/app")],
          plane: [
            { ticket: "TASK-7", title: "Check a change", state: "Todo", preview: "Ticket context" },
          ],
        },
      }),
    );
    await page.goto("http://127.0.0.1:" + (process.env.ORBIT_PORT || 8765));
    await page.locator('nav [data-act="go:engineering"]').click();
    assert.equal(await page.locator(".bucket").count(), 2);
    await page.getByLabel("Filter by Profile").selectOption("work");
    await page.getByLabel("Search pull requests").fill("service #1");
    await page.locator("#rows .work").click();
    assert.match(await page.locator("dialog .work-detail").innerText(), /@work.*org\/service/);
    assert.equal(await page.locator("dialog .prose").textContent(), "<b>Plain text only</b>");
    await page.locator("dialog .work").click();
    assert.equal(await page.locator("dialog .prose").textContent(), "Ticket context");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    assert.equal(await page.locator(".bucket").count(), 2);
  } finally {
    await browser.close();
  }
})();
