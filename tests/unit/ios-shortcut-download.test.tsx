// @vitest-environment jsdom

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { IosShortcutDownload } from "@/components/settings/IosShortcutDownload";
import { ToastProvider } from "@/components/ui/Toast";
import { TRANSACTION_ENDPOINT } from "@/lib/api";
import en from "../../messages/en.json";
import zhHK from "../../messages/zh-HK.json";

const shortcuts = [
  { id: "api", name: "Spendy API" },
  { id: "octopus", name: "Spendy Octopus" },
] as const;
const userId = "test-user";
const token = "abcde-test-api-token";
const replacementToken = "vwxyz-replacement-api-token";

async function renderSettings(language: "en" | "zh-HK") {
  const i18n = createInstance();
  await i18n.init({
    lng: language,
    resources: { en, "zh-HK": zhHK },
  });

  render(
    <I18nextProvider i18n={i18n}>
      <ToastProvider>
        <IosShortcutDownload userId={userId} />
      </ToastProvider>
    </I18nextProvider>
  );
}

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return writeText;
}

function mockTokenFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const body = String(init?.body);
    return Response.json({ data: body.includes("token.rotate") ? replacementToken : token });
  });
}

function expectGuideSteps(
  guide: ReturnType<typeof within>,
  language: "en" | "zh-HK",
  steps: (keyof typeof en.settings.iosShortcut.steps)[]
) {
  const messages = (language === "zh-HK" ? zhHK : en).settings.iosShortcut.steps;
  const list = guide.getByRole("list");
  expect(list.tagName).toBe("OL");
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(steps.length);
  steps.forEach((step, index) => {
    const item = within(items[index]);
    const { title, description } = messages[step];
    expect(item.getByRole("heading", { level: 3, name: title })).toBeTruthy();
    expect(item.getByText(description)).toBeTruthy();
    expect(item.getByRole("img", { name: title }).getAttribute("src")).toBe(
      `/setup/${language}/${step}.webp`
    );
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("iPhone shortcut setup", () => {
  it.each(["en", "zh-HK"] as const)("opens two localized setup guides in %s", async (language) => {
    const fetchToken = mockTokenFetch();
    const writeText = mockClipboard();
    const { iosShortcut, apiToken } = (language === "zh-HK" ? zhHK : en).settings;
    await renderSettings(language);

    const shortcutButton = screen.getByRole("button", { name: iosShortcut.shortcutSetup });
    const walletButton = screen.getByRole("button", { name: iosShortcut.walletSetup });
    expect(screen.getAllByRole("button")).toEqual([shortcutButton, walletButton]);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchToken).not.toHaveBeenCalled();

    fireEvent.click(walletButton);
    const walletGuide = within(screen.getByRole("dialog", { name: iosShortcut.walletSetup }));
    expectGuideSteps(walletGuide, language, ["wallet", "transactions", "card", "notifications"]);
    expect(walletGuide.queryByRole("link")).toBeNull();
    expect(fetchToken).not.toHaveBeenCalled();
    fireEvent.click(walletGuide.getByRole("button", { name: "Close modal" }));
    expect(document.activeElement).toBe(walletButton);

    fireEvent.click(shortcutButton);
    const shortcutGuide = within(screen.getByRole("dialog", { name: iosShortcut.shortcutSetup }));
    expectGuideSteps(shortcutGuide, language, [
      "install",
      "token",
      "endpoint",
      "octopus",
      "automation",
    ]);

    const links = shortcutGuide.getAllByRole("link");
    expect(links).toHaveLength(2);
    shortcuts.forEach(({ id, name }, index) => {
      expect(links[index].getAttribute("href")).toBe(`/shortcuts/spendy-${id}.shortcut`);
      expect(links[index].getAttribute("download")).toBe(`${name}.shortcut`);
    });
    expect(shortcutButton.querySelector("img")?.getAttribute("src")).toBe("/icons/octopus.svg");
    expect(links[1].querySelector("img")?.getAttribute("src")).toBe("/icons/octopus.svg");

    const maskedToken = await shortcutGuide.findByRole("button", { name: /^abcde•+$/ });
    expect(shortcutGuide.queryByText(token, { exact: true })).toBeNull();
    const endpoint = new URL(TRANSACTION_ENDPOINT, window.location.origin).href;

    fireEvent.click(maskedToken);
    expect((await screen.findByRole("alert")).textContent).toBe(apiToken.copySuccess);
    expect(shortcutGuide.queryByText(apiToken.copySuccess)).toBeNull();
    await act(async () =>
      fireEvent.click(shortcutGuide.getByRole("button", { name: apiToken.copyToken }))
    );
    fireEvent.click(shortcutGuide.getByRole("button", { name: endpoint }));
    expect(
      (await screen.findByText(iosShortcut.endpointCopied)).closest('[role="alert"]')
    ).toBeTruthy();
    expect(shortcutGuide.queryByText(iosShortcut.endpointCopied)).toBeNull();
    await act(async () =>
      fireEvent.click(shortcutGuide.getByRole("button", { name: iosShortcut.copyEndpoint }))
    );
    expect(writeText.mock.calls).toEqual([[token], [token], [endpoint], [endpoint]]);
    expect(fetchToken).toHaveBeenCalledExactlyOnceWith(
      "/api/action",
      expect.objectContaining({
        body: JSON.stringify({ action: "token.get", params: {} }),
        headers: expect.objectContaining({ "X-Spendy-User": userId }),
      })
    );
  });

  it("rotates the API token only after confirmation and copies the replacement", async () => {
    const fetchToken = mockTokenFetch();
    const writeText = mockClipboard();
    await renderSettings("en");
    const { iosShortcut, apiToken } = en.settings;
    fireEvent.click(screen.getByRole("button", { name: iosShortcut.shortcutSetup }));
    const guide = within(screen.getByRole("dialog", { name: iosShortcut.shortcutSetup }));
    await guide.findByRole("button", { name: /^abcde•+$/ });

    const regenerate = guide.getByRole("button", { name: apiToken.regenerateToken });
    fireEvent.click(regenerate);
    expect(guide.getByText(apiToken.regenerateConfirmMessage)).toBeTruthy();
    expect(fetchToken).toHaveBeenCalledTimes(1);
    fireEvent.click(guide.getByRole("button", { name: en.common.cancel }));
    expect(guide.queryByText(apiToken.regenerateConfirmMessage)).toBeNull();
    expect(fetchToken).toHaveBeenCalledTimes(1);

    fireEvent.click(regenerate);
    const confirmation = within(
      guide.getByRole("group", { name: apiToken.regenerateConfirmTitle })
    );
    fireEvent.click(confirmation.getByRole("button", { name: apiToken.regenerateToken }));
    const maskedReplacement = await guide.findByRole("button", { name: /^vwxyz•+$/ });
    expect(guide.queryByText(apiToken.regenerateConfirmMessage)).toBeNull();
    expect(fetchToken).toHaveBeenLastCalledWith(
      "/api/action",
      expect.objectContaining({ body: JSON.stringify({ action: "token.rotate", params: {} }) })
    );
    fireEvent.click(maskedReplacement);
    expect((await screen.findByText(apiToken.copySuccess)).closest('[role="alert"]')).toBeTruthy();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(replacementToken);
  });

  it("ships only the two signed shortcut files and the Octopus icon", () => {
    const directory = join(process.cwd(), "public/shortcuts");
    const filenames = shortcuts.map(({ id }) => `spendy-${id}.shortcut`).sort();
    expect(
      readdirSync(directory)
        .filter((name) => name.endsWith(".shortcut"))
        .sort()
    ).toEqual(filenames);
    filenames.forEach((filename) => {
      const file = readFileSync(join(directory, filename));
      expect(file.subarray(0, 4).toString()).toBe("AEA1");
    });
    expect(readFileSync(join(process.cwd(), "public/icons/octopus.svg"), "utf8")).toContain("<svg");
  });
});
