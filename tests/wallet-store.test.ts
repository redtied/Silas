import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openVault } from '../src/main/vault'
import { WalletStore } from '../src/main/wallet-store'

test('legacy wallet session storage migrates into the encrypted vault and round-trips',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'silas-wallet-store-test-'))
 await openVault()
 const legacy=join(dir,'walletconnect.json'), encrypted=join(dir,'walletconnect.bin')
 writeFileSync(legacy,JSON.stringify({session:'synthetic-secret'}))
 const store=await WalletStore.open(dir)
 assert.equal(existsSync(legacy),false)
 assert.ok(readFileSync(encrypted).toString().startsWith('ENC1'))
 assert.equal(await store.getItem('session'),'synthetic-secret')
 await store.setItem('another','synthetic-value')
 await store.removeItem('session')
 const restored=await WalletStore.open(dir)
 assert.deepEqual(await restored.getKeys(),['another'])
 assert.equal(await restored.getItem('another'),'synthetic-value')
})
test('unreadable encrypted store and a different legacy store are preserved',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'silas-wallet-store-test-'))
 await openVault()
 const legacy=join(dir,'walletconnect.json'), encrypted=join(dir,'walletconnect.bin')
 writeFileSync(legacy,JSON.stringify({session:'legacy'}))
 writeFileSync(encrypted,'bad encryption')
 await assert.rejects(()=>WalletStore.open(dir))
 assert.equal(readFileSync(encrypted,'utf8'),'bad encryption')
 assert.ok(existsSync(legacy))
 writeFileSync(encrypted,'ENC1'+JSON.stringify({session:'different'}))
 await assert.rejects(()=>WalletStore.open(dir),/Conflicting/)
 assert.ok(existsSync(legacy))
 assert.ok(existsSync(encrypted))
})
