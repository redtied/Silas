import { strict as assert } from 'node:assert'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { COUNTRY_DATABASE, IP_REFLECTION_URL, lookupLocalCountry, parseReflectedIp } from '../src/main/ip-diagnostic'

test('IP diagnostic accepts only syntactically valid IPv4/IPv6 response strings', () => {
  assert.equal(IP_REFLECTION_URL, 'https://api64.ipify.org?format=json')
  for (const ip of ['192.0.2.1', '2001:db8::1', '::ffff:192.0.2.1']) assert.equal(parseReflectedIp(JSON.stringify({ ip })), ip)
  for(const body of ['{}', 'null', '["ip"]', '{"ip":42}', '{"ip":"fe80::1%lo"}', '{"ip":"host"}', '{"ip":" 1.1.1.1"}', '{"ip":"1.1.1.999"}', '{"ip":"1.1.1.1\\n"}', '<html>']) assert.equal(parseReflectedIp(body), null)
})
test('absent/invalid optional local database safely leaves approximate location unavailable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'silas-dbip-test-'))
  try {
    assert.equal(await lookupLocalCountry('192.0.2.1', dir), undefined)
    await writeFile(join(dir, COUNTRY_DATABASE.file), Buffer.alloc(20))
    assert.equal(await lookupLocalCountry('192.0.2.1', dir), undefined)
    await writeFile(join(dir, COUNTRY_DATABASE.file), Buffer.alloc(COUNTRY_DATABASE.bytes))
    assert.equal(await lookupLocalCountry('192.0.2.1', dir), undefined)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

// Production VPN route setup must not depend on third-party IP lookup results.
test('VPN navigation no longer starts automatic IP checks or waits for diagnostic metadata', async () => {
  const {readFile}=await import('node:fs/promises')
  const windows=await readFile('src/main/windows.ts','utf8'),tabs=await readFile('src/main/tabs.ts','utf8')
  assert.doesNotMatch(windows,/checkProxy\(|prepareTunnelExit|waitTunnelExit/)
  assert.doesNotMatch(tabs,/vpnExitWait|vpnExitUnavailable/)
  assert.match(tabs,/configureProfileRoute\(ses, rule, true, proxySetup, currentProxy\)/)
})
