import { chromium, webkit, devices } from "@playwright/test";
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
      const page = await context.newPage();
      const failures = [];
      page.on("pageerror", (error) => failures.push(error.message));
      page.on("response", (response) => {
        if (new URL(response.url()).pathname.startsWith("/api/") && response.status() >= 400)
          failures.push(response.status() + " " + response.url());
      });
      page.setDefaultTimeout(8000);
      await page.goto(new URL("/transactions/create", url).href);
      const name = "Tea " + (device ?? "desktop");
      await page.locator("#amount:visible").fill("5.75");
      await page.locator("#category-dropdown:visible").selectOption({ index: 1 });
      await page.locator("#name:visible").fill(name);
      await page.locator('button[type="submit"]:visible').click();
      await page.waitForURL("**/transactions");
      await page.getByText(name, { exact: true }).first().waitFor({ state: "visible" });
      // A write from another client must arrive without navigation or manual refresh.
      const synced = "Live " + (device ?? "desktop");
      await run("transactions.createTransaction", {
        type: "income",
        amount: 10,
        name: synced,
        createdAt: Date.now(),
        timezoneOffset: 480,
      });
      await page.getByText(synced, { exact: true }).first().waitFor({ state: "visible" });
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
