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
    const messages = [];
    await page.route("**/api/chat", (route) => {
      messages.push(route.request().postDataJSON());
      return route.fulfill({
        json:
          messages.length === 1
            ? {
                reply: "Review this draft <img src=x>",
                action: "new_decision",
                target: "Keep history",
                project: "TASK-7",
                notes: "Keep 30 days",
              }
            : { reply: "Open the ticket search.", action: "tickets", target: "TASK-7" },
      });
    });
    await page.locator("#bar .ask").click();
    const prompt = page.getByLabel("Message Lia");
    await prompt.fill("Draft a decision");
    await prompt.press("Enter");
    await page.getByRole("button", { name: "Review decision" }).click();
    assert.equal(messages[0].context, "");
    assert.equal(await page.locator(".response img").count(), 0);
    assert.equal(await page.locator("#modal input[name=title]").inputValue(), "Keep history");
    assert.equal(await page.locator("#modal textarea[name=notes]").inputValue(), "Keep 30 days");
    await page.keyboard.press("Escape");
    await page.locator("#bar .ask").click();
    await page.locator("#attach").click();
    await prompt.fill("Find the ticket");
    await page.locator("#send").click();
    await page.getByRole("button", { name: "Open Plane · TASK-7" }).click();
    assert.match(messages[1].context, /Command center/);
    assert.deepEqual(messages[1].history, [["Draft a decision", "Review this draft <img src=x>"]]);
    assert.equal(await page.getByLabel("Search plane tickets").inputValue(), "TASK-7");
    await page.locator("#rows .work").click();
    await page.locator("#modal .ask").click();
    assert.match(await page.locator("#page-excerpt").inputValue(), /Ticket context/);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator('nav [data-act="go:home"]').click();
    const press = (key) => page.keyboard.press(key);
    await press("Control+k");
    const query = page.locator("#query");
    await query.fill("no matches here");
    await press("Enter");
    assert.equal(await query.getAttribute("aria-activedescendant"), null);
    await query.fill("check-6.md");
    assert.equal(await page.locator("#result [role=option]").count(), 2);
    await query.fill("Test preview");
    await press("ArrowDown");
    assert.equal(await query.getAttribute("aria-activedescendant"), "match-1");
    await press("ArrowUp");
    await query.fill("service #1");
    await press("Enter");
    assert.match(await page.locator("#modal .work-detail").innerText(), /org\/service/);
    await press("Escape");
    await press("Meta+k");
    await query.fill("ask lia");
    await press("Enter");
    assert.ok(await prompt.isVisible());
    assert.ok(await page.locator("#page-excerpt").isHidden());
    await press("Escape");
    await press("?");
    assert.equal(await page.locator("#dialog-title").innerText(), "Keyboard shortcuts");
    await press("Escape");
    await press("c");
    await press("j");
    await press("Enter");
    const title = page.locator("#modal input[name=title]");
    await press("Control+Enter");
    assert.ok(await title.evaluate((input) => input.validity.valueMissing));
    await page.keyboard.type("a/cjk?[");
    assert.equal(await title.inputValue(), "a/cjk?[");
    await press("Escape");
    const toggle = page.getByRole("button", { name: "Toggle navigation" });
    const rail = page.locator("#rail");
    await rail.locator(".brand").waitFor();
    assert.equal(await rail.getByText("Lia", { exact: true }).count(), 1);
    assert.equal(await rail.locator(".avatar, .dot").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Quick add" }).count(), 1);
    await press("[");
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
    await rail.getByRole("button", { name: /Keyboard shortcuts/ }).click();
    await press("Escape");
    assert.ok(await rail.isVisible());
    await press("Escape");
    assert.equal(await rail.isVisible(), false);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('nav [data-act="go:engineering"]').click();
    assert.equal(await page.locator(".bucket").count(), 2);
    const work = page.locator("#rows .work").first();
    assert.ok((await work.boundingBox()).height <= 50);
    assert.match(await work.innerText(), /TASK-7/);
    await page.setViewportSize({ width: 320, height: 640 });
    assert.ok(await work.evaluate((row) => row.scrollWidth <= row.clientWidth));
    await page.setViewportSize({ width: 1280, height: 720 });
    await press("c");
    assert.equal(await title.inputValue(), "");
    await press("Escape");
    await page.locator(".tags .on").focus();
    await press("ArrowRight");
    assert.equal(await page.locator(".tags .on:focus").innerText(), "Active");
    await press("ArrowLeft");
    assert.equal(await page.locator(".tags .on:focus").innerText(), "All PRs");
    const searchPR = page.getByLabel("Search pull requests");
    await press("/");
    await page.keyboard.type("a/cjk?[");
    assert.equal(await searchPR.inputValue(), "a/cjk?[");
    await press("Escape");
    assert.equal(await searchPR.inputValue(), "");
    await press("ArrowDown");
    const selected = () => page.locator("#rows .work:focus").getAttribute("data-act");
    const first = await selected();
    await press("j");
    assert.notEqual(await selected(), first);
    await press("k");
    assert.equal(await selected(), first);
    await press("Enter");
    await press("a");
    assert.match(await page.locator("#page-excerpt").inputValue(), /Test preview/);
    await page.keyboard.type("j/k?");
    await press("Shift+Enter");
    assert.equal(await prompt.inputValue(), "j/k?\n");
    await prompt.fill("");
    await press("Escape");
    assert.ok(await page.locator("#modal").isVisible());
    await press("Escape");
    assert.equal(await selected(), first);
    const group = page.locator(".bucket > summary").first();
    await group.click();
    await press("j");
    assert.notEqual(await selected(), first);
    await group.click();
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
    await press("Shift+ArrowRight");
    assert.equal(await page.locator("#file-title").textContent(), "check-0.md");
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
