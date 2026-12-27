import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { markForDeletion, pendingDeletionIds, eraseOneTime, completeOneTime } from '../src/main/one-time'
import { Profiles } from '../src/main/profiles'
import { Secrets } from '../src/main/secrets'
import { Passwords } from '../src/main/passwords'
import { History } from '../src/main/history'
import { SiteRules } from '../src/main/site-rules'
import { openVault, encrypt, decrypt } from '../src/main/vault'
const root = () => { const dir = mkdtempSync(join(tmpdir(), 'silas-onetime-test-')); process.env.SILAS_TEST_DIR = dir; return dir }
const defaults = { mode: 'privacy' as const, syncZone: true, syncLanguage: true, hideWebrtc: true, clientHints: true, geoByCountry: true }
test('creation reserves cleanup before the first profile is published', () => {
  const dir = root()
  const profiles = new Profiles()
  const p = profiles.create('Temporary', defaults, undefined, true)
  assert.equal(p.oneTime, true)
  assert.deepEqual(pendingDeletionIds(), [p.id])
  assert.equal(JSON.parse(readFileSync(join(dir, 'profiles.json'), 'utf8')).find((x: any) => x.id === p.id).oneTime, true)
  writeFileSync(join(dir, 'one-time-deletions.json'), '{broken')
  assert.throws(() => profiles.create('Cannot reserve', defaults, undefined, true), /cleanup could not be reserved/)
  assert.equal(profiles.all().length, 2)
  assert.equal(readFileSync(join(dir, 'one-time-deletions.json'), 'utf8'), '{broken')
})
test('folder failure keeps its ticket; retry erases only temporary data', () => {
  const dir = root()
  mkdirSync(join(dir,'Partitions','profile-1'), {recursive:true})
  const normal = join(dir,'Partitions','profile-1','ordinary.txt')
  writeFileSync(normal,'ordinary profile')
  mkdirSync(join(dir,'profile-data','2'), {recursive:true})
  writeFileSync(join(dir,'profile-data','2','marker.txt'),'temporary')
  // An unexpected regular file must not be recursively deleted as a profile partition.
  const failed = join(dir,'Partitions','profile-2')
  writeFileSync(failed,'not a profile folder')
  assert.equal(markForDeletion([2]), true)
  assert.deepEqual(eraseOneTime([2]), [])
  assert.deepEqual(pendingDeletionIds(), [2])
  assert.equal(existsSync(failed), true)
  unlinkSync(failed); mkdirSync(failed)
  assert.deepEqual(eraseOneTime([2]), [2])
  assert.equal(completeOneTime([2]), true)
  assert.deepEqual(pendingDeletionIds(), [])
  assert.equal(existsSync(failed), false)
  assert.equal(readFileSync(normal,'utf8'),'ordinary profile')
})
test('recovery purges temporary vault entries while preserving ordinary profile data', async () => {
  const dir = root()
  await openVault()
  const put = async (name: string, value: unknown) => writeFileSync(join(dir,name),await encrypt(JSON.stringify(value)))
  await put('secrets.bin',{1:{password:'keep'},2:{password:'remove',totp:'remove'}})
  await put('passwords.bin',{pp:{1:[{host:'example.test',login:'keep',password:'keep',updated:1}],2:[{host:'temp.test',login:'remove',password:'remove',updated:1}]},never:{1:['example.test'],2:['temp.test']},ll:[{id:'a',kind:'email',value:'keep@example.test',label:'keep',profile:1},{id:'b',kind:'email',value:'remove@example.test',label:'remove',profile:2}]})
  const hist = {ii:{1:[{url:'https://example.test',title:'keep',when:1}],2:[{url:'https://temp.test',title:'remove',when:1}]},zz:{}}
  mkdirSync(join(dir,'history'))
  await put(join('history','1.bin'),{ii:{1:hist.ii[1]},zz:{}})
  await put(join('history','2.bin'),{ii:{2:hist.ii[2]},zz:{}})
  await put('history.bin.migrated',hist)
  writeFileSync(join(dir,'site-rules.json'),JSON.stringify({'example.test':1,'temp.test':2}))
  const ss=new Secrets(), pp=new Passwords(), hh=new History(), rr=new SiteRules()
  await Promise.all([ss.load(),pp.load(),hh.load()])
  assert.equal(markForDeletion([2]),true)
  assert.deepEqual(await Promise.all([ss.purgeProfiles([2]),pp.purgeProfiles([2]),hh.purgeProfiles([2])]),[true,true,true])
  assert.equal(rr.purgeProfiles([2]),true)
  assert.equal(completeOneTime([2]),true)
  assert.deepEqual(pendingDeletionIds(),[])
  const read = async (file: string) => JSON.parse((await decrypt(readFileSync(join(dir,file)))).text)
  assert.deepEqual(await read('secrets.bin'),{1:{password:'keep'}})
  const pw=await read('passwords.bin')
  assert.equal(pw.pp[1][0].password,'keep')
  assert.equal(pw.pp[2],undefined)
  assert.equal(pw.never[2],undefined)
  assert.equal(pw.ll.some((x:any)=>x.profile===2),false)
  assert.equal(existsSync(join(dir,'history','2.bin')),false)
  assert.equal((await read(join('history','1.bin'))).ii[1][0].title,'keep')
  assert.equal((await read('history.bin.migrated')).ii[2],undefined)
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'site-rules.json'),'utf8')),{'example.test':1})
})
test('an unreadable encrypted store fails closed and leaves the cleanup ticket', async () => {
  const dir=root(); await openVault()
  writeFileSync(join(dir,'secrets.bin'),'unreadable')
  assert.equal(markForDeletion([2]),true)
  const ss=new Secrets(); await ss.load()
  assert.equal(await ss.purgeProfiles([2]),false)
  assert.deepEqual(pendingDeletionIds(),[2])
  assert.equal(readFileSync(join(dir,'secrets.bin'),'utf8'),'unreadable')
})
