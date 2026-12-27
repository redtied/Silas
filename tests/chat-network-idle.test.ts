import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Chat } from '../src/main/chat'
import { attachPro } from '../src/main/bridge-pro'
import { CH } from '../src/shared/ipc'
import { ipcMain } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

class Socket {
  static instances: Socket[] = []
  sent: string[] = []
  closed = false
  readyState = 1
  onopen?: () => void
  onclose?: () => void
  onmessage?: (e: {data: string}) => void
  onerror?: () => void
  constructor(readonly address: string) { Socket.instances.push(this); assert.equal(address, 'wss://synthetic.invalid') }
  send(text: string) { this.sent.push(text) }
  close() { this.closed = true }
}

test('a late opening socket must not subscribe when chat availability was revoked', async () => {
  const original = globalThis.WebSocket
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  const chat = new Chat()
  const internal = chat as unknown as {isPrivate: Uint8Array; pub: string; relays: string[]}
  internal.isPrivate = new Uint8Array(32)
  internal.pub = '0'.repeat(64)
  internal.relays = ['wss://synthetic.invalid']
  let allowed = true
  chat.enabled = () => allowed
  try {
    await chat.connect()
    const socket = Socket.instances.at(-1)!
    assert.ok(socket)
    allowed = false
    socket.onopen?.()
    assert.equal(socket.sent.length, 0)
    assert.equal(socket.closed, true)
  } finally { chat.turnOff(); globalThis.WebSocket = original }
})

test('a prior socket closing cannot erase a newly connected socket', async () => {
  const original = globalThis.WebSocket
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  const chat = new Chat()
  const internal = chat as unknown as {isPrivate: Uint8Array; pub: string; relays: string[]}
  internal.isPrivate = new Uint8Array(32)
  internal.pub = '0'.repeat(64)
  internal.relays = ['wss://synthetic.invalid']
  try {
    await chat.connect(); const old = Socket.instances.at(-1)!
    chat.turnOff(); await chat.connect(); const current = Socket.instances.at(-1)!
    assert.notEqual(current, old)
    old.onclose?.()
    assert.equal(chat.state().relays[0].connected, true)
  } finally { chat.turnOff(); globalThis.WebSocket = original }
})

test('authorized opening subscribes; revocation closes idle socket and prevents reconnect', async () => {
  const original = globalThis.WebSocket
  globalThis.WebSocket = Socket as unknown as typeof WebSocket
  const chat = new Chat()
  const internal = chat as unknown as {isPrivate: Uint8Array; pub: string; relays: string[]}
  internal.isPrivate = new Uint8Array(32)
  internal.pub = '0'.repeat(64)
  internal.relays = ['wss://synthetic.invalid']
  let allowed = true
  chat.enabled = () => allowed
  try {
    await chat.connect(); const socket = Socket.instances.at(-1)!
    socket.onopen?.(); assert.equal(socket.sent.length, 2)
    allowed = false
    await new Promise(resolve => setTimeout(resolve, 1200))
    assert.equal(socket.closed, true)
    const count = Socket.instances.length
    socket.onclose?.(); await chat.connect()
    assert.equal(Socket.instances.length, count)
  } finally { chat.turnOff(); globalThis.WebSocket = original }
})

test('real Pro bridge state handler is offline for settings, signed-out, disabled, or expired licenses', async () => {
  const handlers = new Map<string, (e: unknown) => unknown>()
  const ipc = ipcMain as unknown as {handle: (channel: string, handler: (e: unknown) => unknown) => void}
  const old = ipc.handle
  ipc.handle = (channel, handler) => { handlers.set(channel, handler) }
  let signedIn = true, feature = true, pro = true, connects = 0
  try {
    attachPro({state: async () => ({status: pro ? 'pro' : 'free'})} as never, {} as never,
      () => signedIn, () => 1, {} as never, {} as never, {} as never,
      {connect: async () => { connects++ }, state: () => ({has: true})} as never,
      async () => ({ok: true, reply: ''}), () => feature)
    const handler = handlers.get(CH.chatState)!
    const event = (page: string) => ({senderFrame: {url: pathToFileURL(join(__dirname, '../startpage', page)).href}})
    await handler(event('settings.html')); assert.equal(connects, 0)
    await handler(event('chat.html')); assert.equal(connects, 1)
    signedIn = false; await handler(event('chat.html')); assert.equal(connects, 1)
    signedIn = true; feature = false; await handler(event('chat.html')); assert.equal(connects, 1)
    feature = true; pro = false; await handler(event('chat.html')); assert.equal(connects, 1)
  } finally { ipc.handle = old }
})
