import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { featureEnabled, mergeFeatures, OPTIONAL_FEATURES } from '../src/shared/features'

test('existing settings keep optional features enabled', () => {
  for (const id of OPTIONAL_FEATURES) assert.equal(featureEnabled(undefined, id), true)
  assert.equal(mergeFeatures(undefined, undefined).gpt, true)
})

test('partial feature updates preserve previous choices', () => {
  const first = mergeFeatures(undefined, { gpt: false, sync: false })
  const second = mergeFeatures(first, { chat: false })
  assert.equal(second.gpt, false)
  assert.equal(second.sync, false)
  assert.equal(second.chat, false)
  assert.equal(second.claude, true)
  assert.equal(mergeFeatures(second, { gpt: true }).gpt, true)
})

test('foreign settings cannot add features or use non-boolean switches', () => {
  const malformed = Object.assign(Object.create({ claude: false }), { gpt: 'false', agent: 0, unknown: false })
  assert.deepEqual(mergeFeatures(undefined, malformed), Object.fromEntries(OPTIONAL_FEATURES.map((id) => [id, true])))
  assert.equal(mergeFeatures({ gpt: false }, null).gpt, false)
})
