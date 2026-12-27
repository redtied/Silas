import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { translationService, translationBatches, translationRequest, translatedLines } from '../src/main/translation-service'

test('Google website settings produce a usable translation request without a key', () => {
  const service = translationService({ server: 'https://translate.google.com/?hl=ru&op=translate', language: 'ru' })
  const request = translationRequest(service, ['Hello', 'Good morning'])
  const url = new URL(request.url)
  assert.equal(request.method, 'GET')
  assert.equal(url.pathname, '/translate_a/t')
  assert.deepEqual(url.searchParams.getAll('q'), ['Hello', 'Good morning'])
  assert.deepEqual(translatedLines('google', [['Привет', 'en'], ['Доброе утро', 'en']], 2), ['Привет', 'Доброе утро'])
})

test('LibreTranslate endpoints work with and without /translate and trailing slash', () => {
  for (const server of ['https://example.org/api', 'https://example.org/api/translate', 'https://example.org/api/translate/']) {
    assert.equal(translationService({ server, language: 'ru' }).url, 'https://example.org/api/translate')
  }
  assert.equal(translationService({ server: 'http://localhost:5000', language: 'ru' }).url, 'http://localhost:5000/translate')
  assert.throws(() => translationService({ server: 'http://remote.example/api', language: 'ru' }), /tr.badServer/)
  assert.throws(() => translationService({ server: 'http://localhost:80@remote.example/api', language: 'ru' }), /tr.badServer/)
})

test('DeepL batches respect the 50-text limit and preserve long-node ordering', () => {
  const texts = [...Array.from({ length: 123 }, (_, index) => String(index)), '😀'.repeat(5000)]
  const batches = translationBatches(texts, 4000)
  const restored = texts.map(() => '')
  for (const batch of batches) {
    assert.ok(batch.length <= 50)
    for (const part of batch) restored[part.index] += part.text
  }
  assert.deepEqual(restored, texts)
  assert.equal(translationService({ server: 'https://www.deepl.com/translator', key: 'test:fx', language: 'ru' }).url, 'https://api-free.deepl.com/v2/translate')
  assert.throws(() => translationService({ server: 'https://www.deepl.com', language: 'ru' }), /tr.needKey/)
})

test('incomplete or empty translation responses are rejected', () => {
  assert.throws(() => translatedLines('libre', { translatedText: ['one'] }, 2), /tr.badAnswer/)
  assert.throws(() => translatedLines('deepl', { translations: [{ text: '' }] }, 1), /tr.badAnswer/)
  assert.throws(() => translatedLines('google', '<html>rate limited</html>', 1), /tr.badAnswer/)
})
