<script lang="ts">
  import { tr } from '../shared/i18n'
  import type { FindApi, SearchState } from '../shared/ipc'

  const api = (window as unknown as { silasFind: FindApi }).silasFind
  let text = $state('')
  let total = $state(0)
  let number = $state(0)
  let field = $state<HTMLInputElement | undefined>()

  api.onState((s: SearchState) => {
    text = s.text; total = s.total; number = s.number
    // Ctrl+F opened: focus in the field and everything selected (a repeated Ctrl+F selects again, as in Chrome)
    if (s.focus2) requestAnimationFrame(() => { field?.focus(); field?.select() })
  })

  const close = () => api.event({ type: 'close' })
  const further = (forward: boolean) => api.event({ type: 'next', forward })
  // We listen for keys on the window, not only on the field: Esc and Enter must work even if focus is on a button or the layer itself
  function hotkeysCall(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); further(!e.shiftKey) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
    else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') { e.preventDefault(); field?.select() }
  }
  const no = $derived(text.length > 0 && total === 0)
</script>

<svelte:window onkeydown={hotkeysCall} />

<!-- The layer lies only under the plate (not over the whole window): the page under it stays live. The margin around is needed so the shadow is not clipped. -->
<div class="plate" class:net={no} role="search">
  <input bind:this={field} bind:value={text} oninput={() => api.event({ type: 'input', text })} placeholder={tr('find.placeholder')} spellcheck="false" autocomplete="off" aria-label={tr('find.placeholder')} />
  <span class="count" aria-live="polite">{#if text}{no ? tr('find.noMatches') : `${number} / ${total}`}{/if}</span>
  <button type="button" class="kn" title={tr('find.prevTip')} aria-label={tr('find.prev')} disabled={!total} onclick={() => further(false)}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 15l6-6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </button>
  <button type="button" class="kn" title={tr('find.nextTip')} aria-label={tr('find.next')} disabled={!total} onclick={() => further(true)}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </button>
  <button type="button" class="kn" title={tr('find.closeTip')} aria-label={tr('find.close')} onclick={close}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
  </button>
</div>

<style>
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button), :global(input) { font: inherit; color: inherit; }
  .plate { position: absolute; left: 10px; top: 10px; right: 10px; bottom: 10px; display: flex; align-items: center; gap: 4px; padding: 0 8px 0 16px; box-sizing: border-box;
    border-radius: var(--pill); background: color-mix(in srgb, var(--bg-sunken) 94%, transparent); backdrop-filter: blur(22px); border: 1px solid var(--line-hi);
    box-shadow: var(--shadow-menu); animation: popup var(--t) var(--ease) both; }
  @keyframes popup { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
  input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: none; background: transparent; font-size: var(--fs-13); user-select: text; }
  input::placeholder { color: var(--dim-2); }
  .count { flex: none; min-width: 52px; text-align: right; color: var(--dim); font-size: var(--fs-12); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .net .count { color: var(--danger); }
  .kn { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer; transition: background var(--t-tap) var(--ease), color var(--t-tap) var(--ease); }
  .kn:hover:not(:disabled) { background: var(--glass-hi); color: var(--text); }
  .kn:disabled { opacity: 0.35; cursor: default; }
  .kn:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ring-soft); }
</style>
