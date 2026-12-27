
import type { ContextState } from '../shared/ipc'

/** Roving focus for tabs and menus. Entries passed in are already visible/enabled. */
export function navigationIndex(count: number, current: number, key: string, axis: 'horizontal' | 'vertical'): number | null {
  if (!Number.isInteger(count) || count <= 0) return null
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  const forward = axis === 'horizontal' ? 'ArrowRight' : 'ArrowDown'
  const back = axis === 'horizontal' ? 'ArrowLeft' : 'ArrowUp'
  if (key !== forward && key !== back) return null
  if (current < 0 || current >= count) return key === forward ? 0 : count - 1
  return (current + (key === forward ? 1 : -1) + count) % count
}

export function contextMenuKey(key: string, shift: boolean): boolean {
  return key === 'ContextMenu' || key === 'F10' && shift
}

/** Do not execute a hidden, disabled or obsolete command, even from the menu renderer. */
export function offeredContextAction(state: ContextState | null, id: string, profile?: number): boolean {
  if (!state) return false
  if (id === 'open-in-profile') {
    return Number.isSafeInteger(profile) && state.items.some(x => x.enabled && !x.separator && x.submenu) &&
      state.profiles.some(x => x.id === profile)
  }
  return profile === undefined && state.items.some(x => x.id === id && x.enabled && !x.separator && !x.submenu)
}
