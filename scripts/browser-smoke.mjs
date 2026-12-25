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
      await page.locator('a[href="/shortcuts/spendy-api.shortcut"]').waitFor();
      assert.deepEqual(failures, []);
      process.stdout.write("Browser passed " + (device ?? "desktop Chromium") + "\n");
    } finally {
      await browser.close();
    }
  }
}
