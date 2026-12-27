import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trustedVaultBackend } from '../src/main/vault'
test('Linux basic_text and unknown storage cannot be treated as a protected vault',()=>{
 for(const backend of ['basic_text','unknown','',undefined]) assert.equal(trustedVaultBackend('linux',backend),false)
 for(const backend of ['gnome_libsecret','kwallet','kwallet5','kwallet6']) assert.equal(trustedVaultBackend('linux',backend),true)
 assert.equal(trustedVaultBackend('win32'),true)
 assert.equal(trustedVaultBackend('darwin'),true)
})
