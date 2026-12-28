import { chromium, webkit, devices, expect } from "@playwright/test";
import assert from "node:assert/strict";

export async function browserSmoke({ url, secret, run }) {
  await run("language.set", { lang: "en" });
  for (const [engine, device] of [
    [chromium, null],
    [chromium, "Pixel 7"],
    [webkit, "iPhone 13"],
  ]) {
    const browser = await engine.launch();
    try {
      const context = await browser.newContext(device ? devices[device] : {});
      await context.addCookies([
        { name: "spendy-session", value: secret, url: url.origin, httpOnly: true, sameSite: "Lax" },
      ]);
      const failures = [];
      context.on("page", (page) => {
        page.on("pageerror", (error) => failures.push(error.message));
      });
      context.on("response", (response) => {
        if (new URL(response.url()).pathname.startsWith("/api/") && response.status() >= 400)
          failures.push(response.status() + " " + response.url());
      });
      context.setDefaultTimeout(8000);
      let page = await context.newPage();
      let receivedRevision = false;
      page.on("websocket", (socket) => {
        if (new URL(socket.url()).pathname === "/api/events") {
          socket.on("framereceived", () => {
            receivedRevision = true;
          });
        }
      });
      await page.goto(new URL("/transactions/create", url).href);
      const name = "Tea " + (device ?? "desktop");
      await page.locator("#amount:visible").fill("5.75");
      await page.locator("#category-dropdown:visible").selectOption({ index: 1 });
      await page.locator("#name:visible").fill(name);
      await page.locator('button[type="submit"]:visible').click();
      await page.waitForURL("**/transactions");
      await page.getByText(name, { exact: true }).first().waitFor({ state: "visible" });
      // A write from another client must arrive without navigation or manual refresh.
      await expect.poll(() => receivedRevision, { timeout: 8000 }).toBe(true);
      const synced = "Live " + (device ?? "desktop");
      await run("transactions.createTransaction", {
        type: "income",
        amount: 10,
        name: synced,
        createdAt: Date.now(),
        timezoneOffset: 480,
      });
      await page.getByText(synced, { exact: true }).first().waitFor({ state: "visible" });

      // A fresh page must boot from the installed service worker with no network.
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      await page.close();
      await context.setOffline(true);
      page = await context.newPage();
      const response = await page.goto(new URL("/transactions", url).href);
      assert.ok(response?.fromServiceWorker(), "Offline navigation must use the service worker");
      await page.getByText(name, { exact: true }).first().waitFor({ state: "visible" });
      await page.getByText(synced, { exact: true }).first().waitFor({ state: "visible" });
      const offline = page.getByRole("status").filter({ hasText: "Offline" });
      await offline.waitFor({ state: "visible" });
      assert.equal(await page.getByRole("button", { name: new RegExp(synced) }).count(), 0);
      await page.getByRole("link", { name: "Categories" }).click();
      await page.locator("main:visible button:disabled").first().waitFor({ state: "visible" });
      await page.getByRole("link", { name: "Transactions", exact: true }).click();
      await page.getByText(synced, { exact: true }).first().waitFor({ state: "visible" });

      // Write during the outage so recovery cannot depend on catching a live update.
      const recovered = "Reconnected " + (device ?? "desktop");
      await run("transactions.createTransaction", {
        type: "income",
        amount: 10,
        name: recovered,
        createdAt: Date.now(),
        timezoneOffset: 480,
      });
      await context.setOffline(false);
      await page.getByText(recovered, { exact: true }).first().waitFor({ state: "visible" });
      await offline.waitFor({ state: "hidden" });

      await page.goto(new URL("/charts", url).href);
      await page.getByText("Expenses and Net Income by Year", { exact: true }).first().waitFor();
      await page.getByText("Monthly Average Expenses", { exact: true }).first().waitFor();
      await page.goto(new URL("/settings", url).href);
      const chinese = engine === webkit;
      if (chinese) {
        await page.emulateMedia({ colorScheme: "dark" });
        await page.locator("#language-select:visible").selectOption("zh-HK");
      }
      const shortcutButton = page.getByRole("button", {
        name: chinese ? "設定記帳捷徑" : "Set Up Transaction Shortcut",
      });
      await shortcutButton.waitFor();
      assert.equal(await page.locator("a[download]").count(), 0);
      await shortcutButton.click();
      const guide = page.locator('[role="dialog"]');
      for (const id of ["api", "octopus"]) {
        await guide.locator(`a[href="/shortcuts/spendy-${id}.shortcut"]`).waitFor();
      }
      const endpoint = guide.getByRole("button", { name: /^https?:\/\// });
      assert.equal(
        await endpoint.evaluate((field) => getComputedStyle(field).whiteSpace),
        "nowrap"
      );
      const copy = guide.getByRole("button", { name: chinese ? "複製密鑰" : "Copy Token" });
      const regenerate = guide.getByRole("button", {
        name: chinese ? "重新產生密鑰" : "Regenerate Token",
      });
      const [copyBox, regenerateBox] = await Promise.all([
        copy.boundingBox(),
        regenerate.boundingBox(),
      ]);
      assert.ok(copyBox && regenerateBox, "Both token actions must be visible");
      assert.equal(regenerateBox.width, copyBox.width);
      assert.equal(regenerateBox.height, copyBox.height);
      assert.equal(regenerateBox.y, copyBox.y);
      assert.ok(regenerateBox.x > copyBox.x + copyBox.width, "Regenerate must be right of Copy");
      const locale = chinese ? "zh-HK" : "en";
      const diagram = guide.locator(`img[src="/setup/${locale}/token.webp"]`);
      await diagram.click();
      await page.locator("dialog[open] img").evaluate((img) => img.decode());
      await page.keyboard.press("Escape");
      await page.locator("dialog[open]").waitFor({ state: "detached" });
      await guide.getByRole("button", { name: "Close modal" }).click();
      await page
        .getByRole("button", {
          name: chinese ? "設定銀包通知" : "Set Up Wallet Notifications",
        })
        .click();
      const card = guide.locator(`img[src="/setup/${locale}/notifications.webp"]`);
      await card.scrollIntoViewIfNeeded();
      await card.evaluate((img) => img.decode());
      assert.equal(await guide.locator("a[download]").count(), 0);
      assert.deepEqual(failures, []);
      process.stdout.write("Browser passed " + (device ?? "desktop Chromium") + "\n");
    } finally {
      await browser.close();
    }
  }
}
