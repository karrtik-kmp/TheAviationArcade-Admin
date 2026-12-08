// Run against a dev server with ROLES_SOURCE=mock and MOCK_ADMIN_EMAILS listing the seeded demo editor.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { signInDemoEditor } from "./seed-auth-emulator.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const origin = process.env.QA_ORIGIN || "http://127.0.0.1:5175";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  colorScheme: "light",
});
try {
  const loginPage = await context.newPage();
  await signInDemoEditor(loginPage, origin);
  // Routes that belong to the public website are not served by the Admin: a plain 404.
  for (const path of ["/api/submissions", "/api/featured?timeZone=bad-zone"])
    assert.equal((await context.request.get(origin + path)).status(), 404, path);
  const page = await context.newPage();
  await page.goto(origin + "/admin", { waitUntil: "domcontentloaded" });
  await page.getByRole("navigation", { name: "Admin sections" }).waitFor();
  await page.screenshot({
    path: "docs/evidence/admin-overview-light.png",
    fullPage: true,
  });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(origin + "/admin", { waitUntil: "domcontentloaded" });
  await page.getByRole("navigation", { name: "Admin sections" }).waitFor();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await writeFile(
    "docs/evidence/api-qa.json",
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        websiteRoutesAbsent: "404",
        adminLightOverflow: false,
        admin360Overflow: false,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    "PASS website-only API routes absent, light admin and 360px admin layout",
  );
} finally {
  await browser.close();
}
