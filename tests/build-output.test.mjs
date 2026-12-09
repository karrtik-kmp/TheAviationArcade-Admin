// Checks the output of `npm run build` (dist/). The tests skip when there is no build yet; run them after a build.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const dist = path.resolve(import.meta.dirname, "..", "dist");
const built = existsSync(path.join(dist, "server")) && existsSync(path.join(dist, "client"));
const options = { skip: built ? false : "run `npm run build` first" };

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : /\.(m?js|cjs|html|json)$/.test(entry.name) ? [full] : [];
  });
}
// The Admin's own source mentions "firebase-admin"; only the package's code carries these markers.
const PACKAGE_CODE = /FirebaseAuthError|FirebaseAppError|ServiceAccountCredential|firebase-admin\/lib\//;

test("the server output keeps firebase-admin as a bare import and bundles no copy", options, () => {
  let bareImports = 0;
  for (const file of files(path.join(dist, "server"))) {
    if (file.endsWith("vinext-externals.json")) continue;
    const code = readFileSync(file, "utf8");
    assert.ok(!PACKAGE_CODE.test(code), `${file} bundles firebase-admin`);
    // every mention is `from"firebase-admin/app"`, `from"firebase-admin/auth"` or an import() of them
    for (const [, specifier] of code.matchAll(/["'`](firebase-admin[^"'`]*)["'`]/g)) {
      assert.match(specifier, /^firebase-admin\/(app|auth)$/, `${file}: ${specifier}`);
      bareImports += 1;
    }
  }
  // lib/firebase-admin.ts is imported by nothing yet (A3 wires it), so zero is fine until then; once something
  // imports it, a bundled copy would trip the check above and a missing external would show here.
  if (bareImports > 0) {
    const externals = JSON.parse(readFileSync(path.join(dist, "server", "vinext-externals.json"), "utf8"));
    assert.ok(externals.includes("firebase-admin"), "vinext-externals.json lists firebase-admin");
  }
});

test("no client chunk contains firebase-admin", options, () => {
  for (const file of files(path.join(dist, "client"))) {
    const code = readFileSync(file, "utf8");
    assert.ok(!code.includes("firebase-admin"), `${file} mentions firebase-admin`);
    assert.ok(!PACKAGE_CODE.test(code), `${file} contains firebase-admin code`);
  }
});
