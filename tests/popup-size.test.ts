import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { popupWindowSize } from '../src/main/popup-size'

test('respects legitimate requested popup dimensions instead of always defaulting', () => {
  assert.deepEqual(popupWindowSize('width=640,height=520'), { width: 640, height: 520 })
  assert.deepEqual(popupWindowSize('popup,WIDTH = 0640, height = 0520,left=40'), { width: 640, height: 520 })
})

test('keeps existing defaults and clamps explicit positive integer sizes', () => {
  for (const features of [null, undefined, '', 'popup']) assert.deepEqual(popupWindowSize(features), { width: 500, height: 700 })
  assert.deepEqual(popupWindowSize('width=650'), { width: 650, height: 700 })
  assert.deepEqual(popupWindowSize('height=580'), { width: 500, height: 580 })
  assert.deepEqual(popupWindowSize('width=1,height=1'), { width: 360, height: 400 })
  assert.deepEqual(popupWindowSize('width=901,height=99999'), { width: 900, height: 900 })
  assert.deepEqual(popupWindowSize('width=' + '9'.repeat(1000) + ',height=0000'), { width: 900, height: 700 })
  assert.deepEqual(popupWindowSize('width=360,height=900'), { width: 360, height: 900 })
})

test('does not interpret other keys, malformed values, or partial numeric tokens', () => {
  assert.deepEqual(popupWindowSize('minwidth=650,maxwidth=700,innerheight=550,nodeIntegration=yes,contextIsolation=no'), { width: 500, height: 700 })
  for (const invalid of ['','0','-1','+600','640px','640.5','6e2','0x200','Infinity','NaN','640=700','ddd']) {
    assert.deepEqual(popupWindowSize('width=' + invalid + ',height=' + invalid), { width: 500, height: 700 })
  }
  assert.deepEqual(popupWindowSize('foo=width=660,fooheight=440,width=650,center=yes'), { width: 650, height: 700 })
})

test('last dimension token wins without altering unrelated browser options', () => {
  assert.deepEqual(popupWindowSize('width=400,width=650,height=500,height=520'), { width: 650, height: 520 })
  assert.deepEqual(popupWindowSize('width=600,width=invalid,height=800'), { width: 500, height: 800 })
  assert.deepEqual(Object.keys(popupWindowSize('width=600,nodeIntegration=yes,sandbox=no,webviewTag=yes')).sort(), ['height', 'width'])
})
