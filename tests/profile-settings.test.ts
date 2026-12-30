import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Settings } from '../src/main/settings'
import { Profiles } from '../src/main/profiles'
import { sanitizeProfileSettings } from '../src/main/profile-settings'
const defaults={mode:'profiles' as const,syncZone:true,syncLanguage:true,hideWebrtc:true,clientHints:true,geoByCountry:true}
const fixture=()=>{process.env.SILAS_TEST_DIR=mkdtempSync(join(tmpdir(),'silas-settings-qa-'))}
test('invalid manual profile inputs are refused without crashing or storing NaN',()=>{
  assert.equal(sanitizeProfileSettings({languages:'en-US',cores:'bogus',memory:99,screen:{width:-1,height:Infinity},gpu:-1,timezone:'Not/AZone'}),undefined)
  assert.deepEqual(sanitizeProfileSettings({languages:['ru-RU','RU-ru','en-US','zh-Hans-CN',{},'x','de-DE'],timezone:'Europe/Minsk'}),{languages:['ru-RU','en-US','zh-Hans-CN','de-DE'],timezone:'Europe/Minsk'})
})
test("new-profile defaults keep antidetect mode and values across restart",()=>{
  fixture(); const settings=new Settings(false)
  settings.set({newProfile:{...defaults,fp:{systemLanguage:true,device:"win",timezone:"Europe/Minsk"}}})
  const dd=new Settings(false).get().newProfile
  assert.equal(dd.mode,"profiles"); assert.equal(dd.fp?.timezone,"Europe/Minsk"); assert.equal(dd.syncZone,true); assert.equal(dd.hideWebrtc,true)
  const p=new Profiles().create("Settings QA",dd)
  assert.equal(p.mode,"profiles"); assert.equal(p.geoByCountry,true); assert.equal(p.fp?.timezone,"Europe/Minsk"); assert.ok(p.fp?.baza)
})
test('profile editor keeps manual settings and profile identity across restart',()=>{
  fixture()
  const profiles=new Profiles()
  const old=profiles.all()[0]
  const fp={languages:['ru-RU','en-US'],timezone:'Europe/Minsk',screen:{width:1920,height:1080},cores:8,memory:8,gpu:0}
  const saved=profiles.fromForm({...old,mode:'profiles',fp})
  assert.equal(typeof saved,'object')
  const restarted=new Profiles().find(old.id); assert.equal(restarted?.mode,'profiles'); assert.deepEqual(restarted?.fp?.languages,['ru-RU','en-US']); assert.equal(restarted?.fp?.timezone,'Europe/Minsk'); assert.equal(restarted?.id,old.id)
})
