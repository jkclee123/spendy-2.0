// @vitest-environment jsdom

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { IosShortcutDownload } from "@/components/settings/IosShortcutDownload";
import { ToastProvider } from "@/components/ui/Toast";
import en from "../../messages/en.json";
import zhHK from "../../messages/zh-HK.json";

const shortcuts = [
  { id: "api", name: "Spendy API" },
  { id: "octopus", name: "Spendy Octopus" },
  { id: "messages", name: "Spendy Messages" },
] as const;
const filenames = shortcuts.map(({ id }) => `spendy-${id}.shortcut`).sort();

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("iOS shortcut downloads", () => {
  it.each(["en", "zh-HK"])(
    "offers the three named shortcuts with localized labels and instructions in %s",
    async (language) => {
      const i18n = createInstance();
      await i18n.init({
        lng: language,
        resources: {
          en: { settings: en.settings },
          "zh-HK": { settings: zhHK.settings },
        },
      });

      render(
        <I18nextProvider i18n={i18n}>
          <ToastProvider>
            <IosShortcutDownload />
          </ToastProvider>
        </I18nextProvider>
      );

      const links = screen.getAllByRole("link");
      expect(links).toHaveLength(3);
      const messages = language === "zh-HK" ? zhHK : en;
      shortcuts.forEach(({ id, name }, index) => {
        expect(links[index].getAttribute("href")).toBe(`/shortcuts/spendy-${id}.shortcut`);
        expect(links[index].getAttribute("download")).toBe(`${name}.shortcut`);
        expect(links[index].textContent).toBe(messages.settings.iosShortcut[id].downloadButton);
        expect(screen.getByText(messages.settings.iosShortcut[id].description)).toBeTruthy();
      });
      expect(screen.getByText(messages.settings.iosShortcut.description)).toBeTruthy();
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      fireEvent.click(
        screen.getByRole("button", { name: messages.settings.iosShortcut.api.copyUrl })
      );
      await screen.findByRole("button", { name: messages.settings.iosShortcut.api.copied });
      expect(writeText).toHaveBeenCalledExactlyOnceWith(
        `${window.location.origin}/functions/v1/create-transaction`
      );
      expect(links[0].querySelector("img")).toBeNull();
      ["wallet", "messages"].forEach((id, index) => {
        const icon = links[index + 1].querySelector("img");
        expect(icon?.getAttribute("src")).toBe(`/icons/${id}.png`);
        expect(icon?.getAttribute("alt")).toBe("");
        expect(icon?.getAttribute("width")).toBe("24");
        expect(icon?.getAttribute("height")).toBe("24");
      });
    }
  );

  it("ships only the three signed shortcut files", () => {
    const directory = join(process.cwd(), "public/shortcuts");
    expect(
      readdirSync(directory)
        .filter((name) => name.endsWith(".shortcut"))
        .sort()
    ).toEqual(filenames);
    filenames.forEach((filename) => {
      const file = readFileSync(join(directory, filename));
      expect(file.subarray(0, 4).toString()).toBe("AEA1");
      expect(file.length).toBeGreaterThan(0);
    });
  });

  it.each(["wallet", "messages"])("ships the %s app icon locally", (id) => {
    const file = readFileSync(join(process.cwd(), "public/icons", `${id}.png`));
    expect(file.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });
});
