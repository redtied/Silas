import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProfileIds } from '../src/main/profile-ids'
import { Profiles } from '../src/main/profiles'
import { Permissions } from '../src/main/permissions'
import type { Session, WebContents } from 'electron'

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-profile-test-'))
  process.env.SILAS_TEST_DIR = dir
  return dir
}
const defaults = { mode: 'privacy' as const, syncZone: true, syncLanguage: true, geoByCountry: true, hideWebrtc: true, clientHints: true }

test('IDs stay reserved after highest profile is deleted and app restarts', () => {
  const dir = fixture()
  let profiles = new Profiles()
  assert.equal(profiles.all()[0].id, 1)
  assert.equal(profiles.create('Second', defaults).id, 2)
  assert.equal(profiles.deleteIt(2), true)
  profiles = new Profiles()
  assert.equal(profiles.create('Third', defaults).id, 3)
  assert.equal(profiles.clone(3)?.id, 4)
  assert.equal(JSON.parse(readFileSync(join(dir, 'profile-id-high-water.json'), 'utf8')), 4)
  assert.equal(profiles.deleteIt(123), false)
})

test('old orphaned partition and profile data cannot attach to new profiles after damaged list', () => {
  const dir = fixture()
  mkdirSync(join(dir, 'Partitions', 'profile-2'), { recursive: true })
  mkdirSync(join(dir, 'profile-data', '17'), { recursive: true })
  const marker = join(dir, 'Partitions', 'profile-2', 'synthetic.txt')
  writeFileSync(marker, 'private synthetic data')
  writeFileSync(join(dir, 'profiles.json'), 'invalid')
  const profiles = new Profiles()
  assert.equal(profiles.all()[0].id, 18)
  assert.equal(profiles.create('New', defaults).id, 19)
  assert.equal(readFileSync(marker, 'utf8'), 'private synthetic data')
})

test('duplicate profile records cannot open one partition under distinct names', () => {
  const dir = fixture()
  writeFileSync(join(dir, 'profiles.json'), JSON.stringify([{ id: 8, name: 'A', mode: 'privacy' }, { id: 8, name: 'B', mode: 'privacy' }]))
  const profiles = new Profiles()
  assert.equal(profiles.all().length, 1)
  assert.equal(profiles.create('Separate', defaults).id, 9)
  const duplicate = new Profiles()
  assert.equal(duplicate.all().length, 2)
})

test('an invalid ID watermark fails closed rather than reusing a previous profile ID', () => {
  const dir = fixture()
  writeFileSync(join(dir, 'profile-id-high-water.json'), 'null')
  assert.throws(() => new ProfileIds(dir, []), /Invalid profile ID/)
})

function mockSession() {
  let request: (...args: any[]) => any = () => { throw Error('handler missing') }
  let check: (...args: any[]) => any = () => { throw Error('handler missing') }
  return {
    session: {
      setDevicePermissionHandler() {},
      setPermissionCheckHandler(fn: typeof check) { check = fn },
      setPermissionRequestHandler(fn: typeof request) { request = fn },
    } as unknown as Session,
    request: (...args: any[]) => request(...args),
    check: (...args: any[]) => check(...args),
  }
}

test('permission decisions persist independently, and late responses cannot recreate deleted profile data', () => {
  const dir = fixture()
  const profiles = new Profiles()
  const a = profiles.all()[0].id, b = profiles.create('Second', defaults).id
  const p = new Permissions(profiles)
  const s1 = mockSession(), s2 = mockSession()
  p.connect(s1.session, a); p.connect(s2.session, b)
  const origin = 'https://example.test', wc = { getURL: () => origin } as unknown as WebContents
  let requestId = 0
  p.ask = (wc, id) => { requestId = id; return wc }
  const replies: boolean[] = []
  s1.request(wc, 'notifications', (value: boolean) => replies.push(value), { requestingUrl: origin })
  p.reply2(requestId, true, true, {} as WebContents) // unrelated sender must not answer
  assert.deepEqual(replies, [])
  p.reply2(requestId, true, true, wc)
  assert.deepEqual(replies, [true])
  assert.equal(s1.check(wc, 'notifications', origin, { requestingUrl: origin }), true)
  assert.equal(s2.check(wc, 'notifications', origin, { requestingUrl: origin }), false)
  const restored = new Permissions(profiles)
  assert.deepEqual(restored.list(a), [{ origin, permission: 'notifications', decision: 'allow' }])
  assert.deepEqual(restored.list(b), [])

  const old = mockSession()
  p.connect(old.session, b) // already connected to s2; requests go through s2
  s2.request(wc, 'clipboard-read', (value: boolean) => replies.push(value), { requestingUrl: origin })
  const pending = requestId
  assert.equal(profiles.deleteIt(b), true)
  p.forgetProfile(b)
  p.reply2(pending, true)
  assert.deepEqual(replies, [true, false])
  assert.equal(existsSync(join(dir, 'profile-data', String(b), 'permissions.json')), false)
  assert.equal(s2.check(wc, 'fullscreen', origin, { requestingUrl: origin }), false)
  s2.request(wc, 'fullscreen', (value: boolean) => replies.push(value), { requestingUrl: origin })
  assert.deepEqual(replies, [true, false, false])
})

test('a rejected editor save cannot partially change the active profile settings', () => {
  fixture()
  const profiles = new Profiles()
  const existing = profiles.all()[0]
  const before = structuredClone(existing)
  const rejected = profiles.fromForm({ ...existing, name: 'Must not change', hideWebrtc: false, downloadFolder: 'not-an-absolute-path' })
  assert.equal(typeof rejected, 'string')
  assert.deepEqual(profiles.find(existing.id), before)
  assert.deepEqual(new Profiles().find(existing.id), before)
})

test('cloning settings does not include website-specific zoom or private notes', () => {
  fixture()
  const profiles = new Profiles()
  const source = profiles.all()[0].id
  profiles.setZoom(source, 'private.example.test', 125)
  profiles.setNotes(source, 'synthetic private note')
  const cloned = profiles.clone(source)
  assert.ok(cloned)
  assert.equal(cloned.zoom, undefined)
  assert.equal(cloned.notes, undefined)
  assert.equal(profiles.find(source)?.zoom?.['private.example.test'], 125)
  assert.equal(profiles.find(source)?.notes, 'synthetic private note')
})

test('strict isolation is off by default, persists only via explicit Privacy choice',()=>{
  fixture()
  let profiles=new Profiles()
  const a=profiles.all()[0], b=profiles.create('Other',defaults)
  assert.notEqual(a.strictIsolation,true)
  assert.notEqual(b.strictIsolation,true)
  assert.equal(typeof profiles.fromForm({...a,strictIsolation:true}),'object')
  profiles=new Profiles()
  const stored=profiles.find(a.id)!
  assert.equal(stored.strictIsolation,true)
  assert.notEqual(profiles.find(b.id)?.strictIsolation,true)
  assert.equal(typeof profiles.fromForm({...stored,strictIsolation:false}),'object')
  assert.notEqual(profiles.find(a.id)?.strictIsolation,true)
  assert.equal(typeof profiles.fromForm({...stored,mode:'profiles',strictIsolation:true}),'object')
  assert.notEqual(profiles.find(a.id)?.strictIsolation,true)
})

test('standalone SharedWorker denial is explicit, profile-scoped, persistent and Privacy-only',()=>{
 fixture();let profiles=new Profiles();const a=profiles.all()[0],b=profiles.create('Other',defaults)
 assert.notEqual(a.blockSharedWorker,true);assert.notEqual(b.blockSharedWorker,true)
 assert.equal(typeof profiles.fromForm({...a,mode:'privacy',blockSharedWorker:true}),'object');profiles=new Profiles()
 const stored=profiles.find(a.id)!;assert.equal(stored.blockSharedWorker,true);assert.notEqual(profiles.find(b.id)?.blockSharedWorker,true)
 assert.equal(typeof profiles.fromForm({...stored,blockSharedWorker:false}),'object');assert.notEqual(profiles.find(a.id)?.blockSharedWorker,true)
 assert.equal(typeof profiles.fromForm({...stored,mode:'profiles',blockSharedWorker:true}),'object');assert.notEqual(profiles.find(a.id)?.blockSharedWorker,true)
})
