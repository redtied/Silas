
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { navigationIndex, contextMenuKey, offeredContextAction } from '../src/shared/ui-navigation'
import type { ContextState } from '../src/shared/ipc'

test('tab navigation wraps, supports Home/End and leaves other keys alone', () => {
  assert.equal(navigationIndex(3, 0, 'ArrowLeft', 'horizontal'), 2)
  assert.equal(navigationIndex(3, 2, 'ArrowRight', 'horizontal'), 0)
  assert.equal(navigationIndex(3, 1, 'Home', 'horizontal'), 0)
  assert.equal(navigationIndex(3, 1, 'End', 'horizontal'), 2)
  assert.equal(navigationIndex(3, 1, 'ArrowDown', 'horizontal'), null)
  assert.equal(navigationIndex(0, -1, 'Home', 'horizontal'), null)
})
test('menu roving focus handles first, last, wrap and unselected input', () => {
  assert.equal(navigationIndex(4, -1, 'ArrowDown', 'vertical'), 0)
  assert.equal(navigationIndex(4, -1, 'ArrowUp', 'vertical'), 3)
  assert.equal(navigationIndex(4, 3, 'ArrowDown', 'vertical'), 0)
  assert.equal(navigationIndex(4, 0, 'ArrowUp', 'vertical'), 3)
  assert.equal(navigationIndex(4, 2, 'Home', 'vertical'), 0)
  assert.equal(navigationIndex(4, 2, 'End', 'vertical'), 3)
})
test('context menu shortcut does not steal ordinary F10', () => {
  assert.equal(contextMenuKey('F10',true), true)
  assert.equal(contextMenuKey('ContextMenu',false), true)
  assert.equal(contextMenuKey('F10',false), false)
})
test('disabled and unoffered context actions and arbitrary profile IDs are rejected', () => {
  const state = { x: 0, y: 0, items: [
    {id:'tab-close',text:'Close',enabled:true},
    {id:'tab-sleep',text:'Sleep',enabled:false},
    {id:'sep',text:'',separator:true,enabled:false},
    {id:'tab-other-profile',text:'Other profile',enabled:true,submenu:true},
  ], profiles:[{id:2,name:'Fixture',mark:{type:'solid',color:'#ffffff'},inOtherWindow:false}] } satisfies ContextState
  assert.ok(offeredContextAction(state,'tab-close'))
  assert.ok(!offeredContextAction(state,'tab-sleep'))
  assert.ok(!offeredContextAction(state,'tab-dup'))
  assert.ok(!offeredContextAction(state,'tab-other-profile'))
  assert.ok(!offeredContextAction(state,'sep'))
  assert.ok(!offeredContextAction(state,'tab-close',2))
  assert.ok(offeredContextAction(state,'open-in-profile',2))
  assert.ok(!offeredContextAction(state,'open-in-profile',99))
  assert.ok(!offeredContextAction({...state,items:state.items.map(i=>({...i,enabled:false}))},'open-in-profile',2))
  assert.ok(!offeredContextAction(null,'tab-close'))
})
