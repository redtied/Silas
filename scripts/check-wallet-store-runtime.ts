// Real system-vault integration; contains synthetic test values only.
import { app } from 'electron'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { openVault } from '../src/main/vault'
import { WalletStore } from '../src/main/wallet-store'
const dir=mkdtempSync(join(tmpdir(),'silas-wallet-vault-qa-'))
app.setPath('userData',dir)
app.whenReady().then(async()=>{
 assert.equal(await openVault(),true)
 const legacy=join(dir,'walletconnect.json')
 const token='synthetic-wallet-session-plaintext-qa'
 writeFileSync(legacy,JSON.stringify({session:token}))
 const store=await WalletStore.open(dir)
 assert.equal(existsSync(legacy),false)
 assert.equal(readFileSync(join(dir,'walletconnect.bin')).includes(Buffer.from(token)),false)
 assert.equal(await store.getItem('session'),token)
 await store.setItem('qa','preserved')
 const reopened=await WalletStore.open(dir)
 assert.equal(await reopened.getItem('qa'),'preserved')
 assert.equal(await reopened.getItem('session'),token)
 console.log('PASS real OS vault: synthetic WalletConnect session persisted encrypted; previous plaintext copy removed only after successful migration')
 app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
