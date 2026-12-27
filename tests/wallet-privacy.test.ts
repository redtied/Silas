import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Session } from 'electron'
import { Wallet } from '../src/main/wallet'
const fake = {} as Session
function setup() {
  const wallet = new Wallet()
  const links = (wallet as unknown as {links:Map<number,unknown>}).links
  links.set(11,{theme:'local-test-a',address:'synthetic-a',networkId:'0x89',solAddress:'synthetic-sol-a',sites:new Set<string>()})
  links.set(22,{theme:'local-test-b',address:'synthetic-b',networkId:'0x1',solAddress:'synthetic-sol-b',sites:new Set<string>()})
  return wallet
}
test('wallet identity is invisible until the requesting origin grants explicit access',async()=>{
  const wallet=setup(), a='https://a.example.test', b='https://b.example.test'
  assert.deepEqual(await wallet.request(11,a,'eth_accounts',[],fake),{result:[]})
  assert.deepEqual(await wallet.request(11,a,'eth_chainId',[],fake),{result:'0x1'})
  assert.equal(wallet.approvedOrigin(11,a),false)
  assert.equal('error' in await wallet.request(11,a,'eth_requestAccounts',[],fake,async()=>false),true)
  assert.deepEqual(await wallet.request(11,a,'eth_requestAccounts',[],fake,async()=>true),{result:['synthetic-a']})
  assert.equal(wallet.approvedOrigin(11,a),true)
  assert.deepEqual(await wallet.request(11,a,'eth_accounts',[],fake),{result:['synthetic-a']})
  assert.deepEqual(await wallet.request(11,b,'eth_accounts',[],fake),{result:[]})
  assert.deepEqual(await wallet.request(22,a,'eth_accounts',[],fake),{result:[]})
  assert.equal(wallet.approvedOrigin(22,a),false)
  assert.equal('error' in await wallet.request(11,b,'eth_sign',[],fake),true)
  assert.equal('error' in await wallet.request(11,b,'sol_signMessage',[],fake),true)
  assert.deepEqual(await wallet.request(11,a,'sol_connect',[],fake),{result:{address:'synthetic-sol-a'}})
})
test('unapproved or unsupported wallet capabilities do not reach network',async()=>{
  const wallet=setup(), origin='https://a.example.test'
  assert.equal('error' in await wallet.request(11,origin,'wallet_requestPermissions',[{unknown:true}],fake,async()=>true),true)
  assert.equal('error' in await wallet.request(11,origin,'eth_getBalance',[],fake),true)
  assert.equal('error' in await wallet.request(11,origin,'wallet_switchEthereumChain',[{chainId:'0x89'}],fake),true)
  assert.equal('error' in await wallet.request(11,'file:///not-a-site','eth_requestAccounts',[],fake,async()=>true),true)
  assert.deepEqual(await wallet.request(11,origin,'wallet_requestPermissions',[{eth_accounts:{}}],fake,async()=>true),{result:[{parentCapability:'eth_accounts'}]})
})
test('protected route never opens an unverified WalletConnect session or discloses a previous account',async()=>{
  const wallet=setup(), origin='https://a.example.test'
  await wallet.request(11,origin,'eth_requestAccounts',[],fake,async()=>true)
  let revoked:string[]=[]
  wallet.onChange=(id,previous)=>{if(id===11&&previous)revoked=[...previous]}
  wallet.allowed=id=>id!==11
  assert.equal(wallet.state(11).address,'')
  assert.equal(wallet.state(11).solAddress,'')
  assert.equal(wallet.state(11).linked,false)
  assert.equal('error' in await wallet.link4(11),true)
  assert.equal('error' in await wallet.request(11,origin,'eth_accounts',[],fake),true)
  wallet.enforceRouting()
  assert.deepEqual(revoked,[origin])
  assert.equal(wallet.state(22).address,'synthetic-b')
  wallet.allowed=()=>true
  assert.equal(wallet.state(11).address,'')
})

function fakeRelay(wallet: Wallet) {
  const calls = { sessions: [] as string[], pairings: [] as string[], localSessions: [] as string[], localPairings: [] as string[], keys: [] as string[], closed: 0, opened: 0 }
  const topic = 'a'.repeat(64)
  let approve!: (session: { topic: string; namespaces: { eip155: { accounts: string[] } } }) => void
  const approval = new Promise<{ topic: string; namespaces: { eip155: { accounts: string[] } } }>((done) => { approve = done })
  const relayer = {
    connected: true, transportExplicitlyClosed: false,
    transportClose: async () => { calls.closed++; relayer.connected = false; relayer.transportExplicitlyClosed = true },
    transportOpen: async () => { calls.opened++; relayer.connected = true; relayer.transportExplicitlyClosed = false },
  }
  const client = {
    core: { relayer, pairing: { disconnect: async ({topic}: {topic: string}) => { calls.pairings.push(topic) } },
      crypto: { deleteSymKey: async (key: string) => { calls.keys.push(key) } } },
    pairing: { delete: async (key: string) => { calls.localPairings.push(key) } },
    session: { delete: async (key: string) => { calls.localSessions.push(key) } },
    disconnect: async ({topic}: {topic: string}) => { calls.sessions.push(topic) },
    connect: async () => ({ uri: 'wc:' + topic + '@2?relay-protocol=irn', approval: () => approval }),
  }
  ;(wallet as unknown as { client: unknown }).client = client
  wallet.configured = () => true
  return { calls, relayer, approve, client, topic }
}
const settle = async () => { await new Promise<void>((done) => setImmediate(done)); await new Promise<void>((done) => setImmediate(done)) }

test('changing a linked profile to protected retires its SDK session and closes only an idle relay (mocked)', async () => {
  const wallet = setup(), { calls } = fakeRelay(wallet)
  wallet.allowed = (id) => id !== 11
  wallet.enforceRouting()
  await settle()
  assert.deepEqual(calls.sessions, ['local-test-a'])
  assert.equal(calls.closed, 0) // another explicitly direct profile still has its link
  assert.equal(wallet.state(11).linked, false)
  assert.equal(wallet.state(22).linked, true)
  wallet.allowed = () => false
  wallet.enforceRouting()
  await settle()
  assert.deepEqual(calls.sessions, ['local-test-a', 'local-test-b'])
  assert.equal(calls.closed, 1)
  assert.equal(calls.opened, 0)
})

test('pending pairing revoked on route change, and late approval is removed locally without reconnecting (mocked)', async () => {
  const wallet = new Wallet(), { calls, approve, topic } = fakeRelay(wallet)
  assert.ok('link' in await wallet.link4(11))
  assert.equal(wallet.state(11).waiting, true)
  wallet.allowed = () => false
  wallet.enforceRouting()
  await settle()
  assert.deepEqual(calls.pairings, [topic])
  assert.equal(calls.closed, 1)
  assert.equal(wallet.state(11).waiting, false)
  approve({ topic: 'synthetic-late-session', namespaces: { eip155: { accounts: ['eip155:1:synthetic'] } } })
  await settle()
  assert.deepEqual(calls.localSessions, ['synthetic-late-session'])
  assert.deepEqual(calls.keys, ['synthetic-late-session'])
  assert.deepEqual(calls.sessions, [])
  assert.equal(calls.opened, 0)
  assert.equal(wallet.state(11).linked, false)
})

test('route change during pending SDK connect prevents even a late QR or session (mocked)', async () => {
  const wallet = new Wallet(), { calls, approve, client, topic } = fakeRelay(wallet)
  const reply = await client.connect()
  let release!: () => void
  client.connect = () => new Promise((resolve) => { release = () => resolve(reply) })
  const connecting = wallet.link4(11)
  await settle()
  assert.equal(typeof release, 'function')
  wallet.allowed = () => false
  wallet.enforceRouting()
  await settle()
  release()
  assert.ok('error' in await connecting)
  approve({ topic: 'synthetic-after-route-change', namespaces: { eip155: { accounts: ['eip155:1:synthetic'] } } })
  await settle()
  assert.equal(wallet.state(11).waiting, false)
  assert.deepEqual(calls.localPairings, [topic])
  assert.deepEqual(calls.localSessions, ['synthetic-after-route-change'])
  assert.deepEqual(calls.pairings, [])
  assert.deepEqual(calls.sessions, [])
  assert.equal(calls.opened, 0)
})
