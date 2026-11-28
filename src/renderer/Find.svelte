<script lang="ts">
  import { слово } from '../shared/i18n'
  import type { ПоискAPI, СостояниеПоиска } from '../shared/ipc'

  const api = (window as unknown as { silasFind: ПоискAPI }).silasFind
  let текст = $state('')
  let всего = $state(0)
  let номер = $state(0)
  let поле = $state<HTMLInputElement | undefined>()

  api.наСостояние((s: СостояниеПоиска) => {
    текст = s.текст; всего = s.всего; номер = s.номер
    // Открыли Ctrl+F — фокус в поле и всё выделено (повторный Ctrl+F выделяет заново, как в Chrome)
    if (s.фокус) requestAnimationFrame(() => { поле?.focus(); поле?.select() })
  })

  const закрыть = () => api.событие({ тип: 'закрыть' })
  const дальше = (вперёд: boolean) => api.событие({ тип: 'дальше', вперёд })
  // Клавиши слушаем на окне, а не только на поле: Esc и Enter должны работать, даже если фокус на кнопке или на самом слое
  function клавиши(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); дальше(!e.shiftKey) }
    else if (e.key === 'Escape') { e.preventDefault(); закрыть() }
    else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') { e.preventDefault(); поле?.select() }
  }
  const нет = $derived(текст.length > 0 && всего === 0)
</script>

<svelte:window onkeydown={клавиши} />

<!-- Слой лежит только под плашкой (не на всё окно): страница под ним остаётся живой. Поле вокруг нужно, чтобы тень не обрезалась. -->
<div class="plashka" class:net={нет} role="search">
  <input bind:this={поле} bind:value={текст} oninput={() => api.событие({ тип: 'ввод', текст })} placeholder={слово('find.placeholder')} spellcheck="false" autocomplete="off" aria-label={слово('find.placeholder')} />
  <span class="schet" aria-live="polite">{#if текст}{нет ? слово('find.noMatches') : `${номер} / ${всего}`}{/if}</span>
  <button type="button" class="kn" title={слово('find.prevTip')} aria-label={слово('find.prev')} disabled={!всего} onclick={() => дальше(false)}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 15l6-6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </button>
  <button type="button" class="kn" title={слово('find.nextTip')} aria-label={слово('find.next')} disabled={!всего} onclick={() => дальше(true)}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </button>
  <button type="button" class="kn" title={слово('find.closeTip')} aria-label={слово('find.close')} onclick={закрыть}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
  </button>
</div>

<style>
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button), :global(input) { font: inherit; color: inherit; }
  .plashka { position: absolute; left: 10px; top: 10px; right: 10px; bottom: 10px; display: flex; align-items: center; gap: 4px; padding: 0 8px 0 16px; box-sizing: border-box;
    border-radius: var(--pill); background: color-mix(in srgb, var(--bg-sunken) 94%, transparent); backdrop-filter: blur(22px); border: 1px solid var(--line-hi);
    box-shadow: var(--shadow-menu); animation: vsplyt var(--t) var(--ease) both; }
  @keyframes vsplyt { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
  input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: none; background: transparent; font-size: var(--fs-13); user-select: text; }
  input::placeholder { color: var(--dim-2); }
  .schet { flex: none; min-width: 52px; text-align: right; color: var(--dim); font-size: var(--fs-12); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .net .schet { color: var(--danger); }
  .kn { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer; transition: background var(--t-tap) var(--ease), color var(--t-tap) var(--ease); }
  .kn:hover:not(:disabled) { background: var(--glass-hi); color: var(--text); }
  .kn:disabled { opacity: 0.35; cursor: default; }
  .kn:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ring-soft); }
</style>
