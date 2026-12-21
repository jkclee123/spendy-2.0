// @vitest-environment jsdom

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import vercel from "../../vercel.json";

it("allows the system theme script under the production Content Security Policy", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const page = new DOMParser().parseFromString(html, "text/html");
  const script = Array.from(page.head.querySelectorAll("script:not([src])")).find((element) =>
    element.textContent.includes("prefers-color-scheme")
  );
  if (!script) throw new Error("Missing inline system theme script in index.html");

  // CSP hashes include the whitespace inside the script tags.
  const hash = createHash("sha256").update(script.textContent).digest("base64");
  const policy = vercel.headers
    .find((rule) => rule.source === "/(.*)")
    ?.headers.find((header) => header.key === "Content-Security-Policy")?.value;
  const sources = policy
    ?.split(";")
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === "script-src");
  expect(sources).toContain(`'sha256-${hash}'`);
});
