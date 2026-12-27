import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
const root=process.cwd()
test("public candidate has no executable profile identity override or automated reputation warmup",()=>{
  for (const p of ["src/fingerprint/inject.ts","src/main/device-navigator.ts","src/fingerprint/clienthints.ts","src/fingerprint/device-db.ts","src/main/warmup.ts"]) assert.equal(existsSync(join(root,p)),false,p)
  for(const p of ["src/main/tabs.ts","src/main/index.ts","src/preload/page.ts","src/preload/service-worker.ts"]) {
    const s=readFileSync(join(root,p),"utf8")
    assert.doesNotMatch(s,/Emulation\.set(?:UserAgent|Timezone|Geolocation|DeviceMetrics)|\.setUserAgent\(|userAgentFallback|--silas-fp=/,p)
  }
})
