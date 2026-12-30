import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
const root = process.cwd()
const read = (p: string) => readFileSync(join(root, p), "utf8")
test("antidetect engine, device database and profile warm-up are part of the build", () => {
  for (const p of [
    "src/fingerprint/inject.ts", "src/fingerprint/clienthints.ts", "src/fingerprint/consistency.ts", "src/fingerprint/device-db.ts",
    "src/fingerprint/geo.ts", "src/fingerprint/languages.ts", "src/fingerprint/templates.ts",
    "src/main/device-navigator.ts", "src/main/warmup.ts",
  ]) assert.equal(existsSync(join(root, p)), true, p)
})
test("the engine is wired into tabs, startup and the preloads", () => {
  assert.match(read("src/main/tabs.ts"), /applySessionFingerprint/)
  assert.match(read("src/main/tabs.ts"), /--silas-fp=/)
  assert.match(read("src/preload/page.ts"), /--silas-fp=/)
  assert.match(read("src/preload/service-worker.ts"), /hardwareConcurrency/)
  assert.match(read("src/main/index.ts"), /new Warmup\(/)
})
