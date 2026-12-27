import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { isHttpErrorStatus, externalHttpAddress, EMPTY_HTTP_BODY } from '../src/main/http-error'

test('only actual HTTP client and server errors qualify', () => {
  for (const n of [400, 401, 403, 423, 468, 499, 500, 599]) assert.ok(isHttpErrorStatus(n))
  for (const n of [-105, 0, 200, 204, 301, 399, 600, 400.5, NaN, Infinity]) assert.ok(!isHttpErrorStatus(n))
})
test('opening externally is limited to complete HTTP(S) addresses without user credentials', () => {
  assert.equal(externalHttpAddress('https://example.test/a?b=c#d'), 'https://example.test/a?b=c#d')
  assert.equal(externalHttpAddress('http://127.0.0.1:8080/a'), 'http://127.0.0.1:8080/a')
  for (const url of ['file:///C:/test', 'javascript:alert(1)', 'data:text/html,test', 'https://u:p@example.test/', 'https://u@example.test/', 'tg://test', '']) assert.equal(externalHttpAddress(url), null)
})

// Exercise the exact isolated-world probe with synthetic document shapes. The
// native fixture separately verifies a real Chromium HTTP response and graphic.
test('empty HTTP document probe preserves author-owned root visual attributes', () => {
  const probe = (opts: { html?: string[]; body?: string[]; text?: string; children?: number; active?: boolean; contentType?: string; ready?: string; pre?: boolean } = {}) => {
    const root = (attributes: string[]) => ({ hasAttribute: (name: string) => attributes.includes(name) })
    return runInNewContext(EMPTY_HTTP_BODY, { document: {
      readyState: opts.ready ?? 'complete', contentType: opts.contentType ?? 'text/html',
      querySelector: () => opts.active ? {} : null, documentElement: root(opts.html ?? []),
      body: { ...root(opts.body ?? []), textContent: opts.text ?? '', childElementCount: opts.children ?? 0,
        firstElementChild: opts.pre ? {tagName:'PRE', childElementCount:0} : {tagName:'DIV',childElementCount:0} },
    } })
  }
  assert.equal(probe(), true, 'truly empty HTML')
  assert.equal(probe({text:'  \n '}), true, 'whitespace-only HTML')
  for (const attr of ['style','background','bgcolor']) {
    assert.equal(probe({body:[attr]}), false, 'body '+attr)
    assert.equal(probe({html:[attr]}), false, 'HTML root '+attr)
  }
  assert.equal(probe({text:'Site-owned error'}), false)
  assert.equal(probe({children:1}), false)
  assert.equal(probe({active:true}), false)
  assert.equal(probe({ready:'loading'}), false)
  assert.equal(probe({contentType:'application/json'}), false)
  assert.equal(probe({contentType:'text/plain'}), true)
  assert.equal(probe({contentType:'text/plain',children:1,pre:true,body:['style']}), true, 'native empty plain-text layout')
  assert.equal(probe({contentType:'text/plain',text:'Server error'}), false)
})
