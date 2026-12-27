// Runs against real main-process classes with isolated data and a loopback-only translation server.
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'

const scratch = mkdtempSync(join(tmpdir(), 'silas-features-check-'))
await build({
  stdin: { contents: "export {Settings} from './src/main/settings'; export {AiPanel} from './src/main/ai-panel'; export {Agent} from './src/main/agent'; export {Synchronizer} from './src/main/window-sync'; export {Translation} from './src/main/translation'; export {Chat} from './src/main/chat'", resolveDir: process.cwd() },
  outfile: join(scratch, 'features.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error',
})

async function check() {
  const { app, session } = require('electron')
  const { strict: assert } = require('node:assert')
  const { writeFileSync } = require('node:fs')
  const { createServer } = require('node:http')
  const { Settings, AiPanel, Agent, Synchronizer, Translation, Chat } = require('./features.cjs')
  app.setPath('userData', __dirname)
  await app.whenReady()
  let server
  try {
    const settings = new Settings()
    assert.equal(settings.enabled('gpt'), true)
    settings.set({ features: { gpt: false } })
    settings.set({ features: { sync: false } })
    assert.equal(new Settings().enabled('gpt'), false)
    assert.equal(new Settings().enabled('sync'), false)
    assert.equal(settings.enabled('claude'), true)
    let changes = 0
    settings.onFeaturesChanged = () => changes++
    settings.set({ features: { gpt: false } })
    assert.equal(changes, 0)
    settings.set({ features: { agent: false, chat: false, translation: false } })
    assert.equal(changes, 1)

    let closed = 0, loaded = 0
    const site = { webContents: { close: () => closed++, focus() {}, getURL: () => 'https://example.test/' } }
    const header = { webContents: { isDestroyed: () => false, send() {} } }
    const panel = Object.assign(Object.create(AiPanel.prototype), {
      settings, service: 'gpt', opened: true, preparing: false, featureGeneration: 0, site, header, widthPx: 460,
      win: { contentView: { removeChildView() {} } }, tabList: { setRightInset() {}, focus() {}, profileForPanel: () => 1, viewForPanel: async () => { loaded++; return site } },
      toTop() {}, layout() {},
    })
    panel.featuresChanged()
    assert.equal(closed, 1)
    assert.equal(panel.opened, false)
    await panel.open('gpt')
    await panel.setService('agent')
    assert.equal(loaded, 0)
    await panel.toggle()
    assert.equal(panel.service, 'claude')
    assert.equal(loaded, 1)
    settings.set({ features: { claude: false } })
    panel.featuresChanged()
    await panel.toggle()
    assert.equal(loaded, 1)

    const running = new AbortController(), chatRunning = new AbortController()
    const agent = Object.assign(Object.create(Agent.prototype), { settings, running, chatRunning, chatSnapshot: {} })
    agent.featuresChanged()
    assert.ok(running.signal.aborted && chatRunning.signal.aborted)
    assert.equal(await agent.snapshotForChat({}), '')
    assert.equal((await agent.performFromChat({}, 'SILAS: click 1')).executed, 0)
    const sync = Object.assign(Object.create(Synchronizer.prototype), { settings, leading: null, leadingWindow: {}, timer: null, sizes: new Map() })
    sync.featuresChanged()
    assert.equal(sync.leadingWindow, null)

    let relayAttempts = 0, relayCloses = 0
    const chat = Object.assign(Object.create(Chat.prototype), { enabled: () => settings.enabled('chat'), isPrivate: Buffer.alloc(32, 1), wantLink: false, relays: ['wss://example.test'], connections: new Map([['relay', { close: () => relayCloses++ }]]), returns: new Map(), dropouts: new Map(), raise: () => relayAttempts++ })
    await chat.connect()
    assert.equal(relayAttempts, 0)
    chat.turnOff()
    assert.equal(relayCloses, 1)
    assert.ok('error' in await chat.submit('test'))
    settings.set({ features: { chat: true } })
    await chat.connect()
    assert.equal(relayAttempts, 1)

    const translator = new Translation(settings)
    assert.deepEqual(await translator.toggle({}, {}), { error: 'features.disabled' })
    let requests = 0, applied = 0
    server = createServer((_request, response) => {
      requests++
      settings.set({ features: { translation: false } })
      response.destroy()
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    settings.set({ features: { translation: true }, translation: { server: 'http://127.0.0.1:' + server.address().port, language: 'ru' } })
    settings.onFeaturesChanged = () => translator.featuresChanged()
    const page = { id: 7, isDestroyed: () => false, getURL: () => 'https://example.test/', on() {}, once() {}, executeJavaScriptInIsolatedWorld: async (_world, scripts) => { if (scripts[0].code.includes(')("collect"')) return ['Hello']; applied++; return 1 } }
    assert.deepEqual(await translator.toggle(page, session.fromPartition('features-translation')), { error: 'features.disabled' })
    assert.equal(requests, 1)
    assert.equal(applied, 0)
    assert.deepEqual(await translator.toggle(page, {}), { error: 'features.disabled' })
    writeFileSync(__dirname + '/settings.json', JSON.stringify({ language: 'ru', features: { gpt: false, unknown: false } }))
    const migrated = new Settings()
    assert.equal(migrated.enabled('gpt'), false)
    assert.equal(migrated.enabled('agent'), true)
    assert.equal('unknown' in migrated.get().features, false)
    console.log('PASS: persistence and migration, disabled AI entry points and fallback, panel cleanup, agent cancellation, synchronizer shutdown, chat disconnection, translation abort.')
    app.exit(0)
  } catch (error) { console.error(error); app.exit(1) }
  finally { server?.closeAllConnections(); server?.close() }
}
writeFileSync(join(scratch, 'main.cjs'), '(' + check.toString() + ')()')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(resolve('node_modules/electron/dist/electron.exe'), [join(scratch, 'main.cjs')], { stdio: 'inherit', env })
child.on('exit', code => { process.exitCode = code ?? 1 })
