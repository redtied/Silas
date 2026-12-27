import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { CosmeticFilter } from '@ghostery/adblocker'
import { encodeScriptletArguments, fetchFilters, UPSTREAM_FILTERS, RUSSIAN_FILTERS } from '../src/blocker/filter-lists'

test('upstream scriptlet arguments survive Ghostery resource decoding', () => {
  const original = 'www.youtube.com##+js(rpnt, script, /foo%bar/\\,test, value%20with space)'
  const before = CosmeticFilter.parse(original)!.parseScript()!
  const after = CosmeticFilter.parse(encodeScriptletArguments(original))!.parseScript()!
  assert.equal(after.name, before.name)
  assert.deepEqual(after.args.map(decodeURIComponent), before.args)
})

test('network rules, preprocessor conditions and cosmetic exceptions survive conversion', () => {
  const list = '!#if env_chromium\n||example.com/ads^$script\nexample.com##.ad\nexample.com#@#+js()\n!#endif'
  assert.equal(encodeScriptletArguments(list), list)
})

test('filter refresh omits credentials/referrer, rejects redirects and preserves resources and scriptlets', async () => {
  const prior = globalThis.fetch
  const filter = 'www.youtube.com##+js(rpnt, script, /foo%bar/)'
  const resources = '{"scriptlets":[]}'
  let calls = 0
  try {
    globalThis.fetch = async (input, options) => {
      calls++
      assert.equal(options?.credentials, 'omit')
      assert.equal(options?.referrerPolicy, 'no-referrer')
      assert.equal(options?.redirect, 'error')
      assert(options?.signal instanceof AbortSignal)
      return new Response(String(input).startsWith(UPSTREAM_FILTERS) ? filter : resources,
        { headers: { 'content-type': 'text/plain', 'content-length': '1', 'content-encoding': 'gzip' } })
    }
    const converted = await fetchFilters(UPSTREAM_FILTERS + 'filters.txt')
    assert.equal(await converted.text(), encodeScriptletArguments(filter))
    assert.equal(converted.headers.get('content-length'), null)
    assert.equal(converted.headers.get('content-encoding'), null)
    assert.equal(await (await fetchFilters('https://raw.githubusercontent.com/example/assets/resources.json')).text(), resources)
    await assert.rejects(() => fetchFilters('http://example.test/filters.txt'), /Invalid filter endpoint/)
    await assert.rejects(() => fetchFilters('https://user:password@example.test/filters.txt'), /Invalid filter endpoint/)
    assert.equal(calls, 2)
  } finally { globalThis.fetch = prior }
})

test('all filter response bodies are bounded even with misleading Content-Length', async () => {
  const prior = globalThis.fetch
  try {
    for (const address of [UPSTREAM_FILTERS + 'filters.txt', 'https://example.test/resources.json']) {
      let cancelled = false, chunks = 0
      globalThis.fetch = async () => new Response(new ReadableStream<Uint8Array>({
        pull(controller) { chunks++; controller.enqueue(new Uint8Array(1024 * 1024)) },
        cancel() { cancelled = true },
      }), { headers: { 'content-length': '1' } })
      await assert.rejects(() => fetchFilters(address), /response limit/)
      assert(cancelled)
      assert(chunks <= 10)
    }
    let cancelled = false
    globalThis.fetch = async () => new Response(new ReadableStream<Uint8Array>({
      cancel() { cancelled = true },
    }), { status: 503 })
    await assert.rejects(() => fetchFilters('https://example.test/filters.txt'), /HTTP 503/)
    assert(cancelled)
  } finally { globalThis.fetch = prior }
})

test('canonical RU AdList subscriptions are requested directly and redirects remain rejected', async () => {
  const prior = globalThis.fetch
  const calls: string[] = []
  try {
    assert.deepEqual([...RUSSIAN_FILTERS], [
      'https://easylist-downloads.adblockplus.org/ruadlist.txt',
      'https://easylist-downloads.adblockplus.org/cntblock.txt',
    ])
    globalThis.fetch = async (input, options) => {
      calls.push(String(input))
      assert.equal(options?.redirect, 'error')
      assert.equal(options?.credentials, 'omit')
      assert.equal(options?.referrerPolicy, 'no-referrer')
      return new Response('! Synthetic filter\n||example.test/ads^')
    }
    for (const address of RUSSIAN_FILTERS) assert.match(await (await fetchFilters(address)).text(), /example\.test/)
    assert.deepEqual(calls, [...RUSSIAN_FILTERS])
    let cancelled = false
    globalThis.fetch = async (input, options) => {
      calls.push(String(input))
      assert.equal(options?.redirect, 'error')
      return new Response(new ReadableStream<Uint8Array>({cancel(){cancelled=true}}),
        { status: 302, headers: { location: 'https://unrelated.test/filters.txt' } })
    }
    await assert.rejects(() => fetchFilters(RUSSIAN_FILTERS[0]), /HTTP 302/)
    assert(cancelled)
    assert.equal(calls.length, 3)
    assert(!calls.includes('https://unrelated.test/filters.txt'))
  } finally { globalThis.fetch = prior }
})
