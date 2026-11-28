<script lang="ts">
  import { tick } from 'svelte'
  import type { ТекстПлашки } from '../shared/ipc'
  import { слово } from '../shared/i18n'

  const api = (window as unknown as { silasPlate: { наТекст(cb: (т: ТекстПлашки & { макс?: number }) => void): void; размер(w: number, h: number): void } }).silasPlate
  let т = $state<ТекстПлашки | null>(null)
  let макс = $state(600)
  let el = $state<HTMLElement | null>(null)
  // Ключ перерисовки: на каждый новый адрес плашка заново «въезжает» (opacity + translateY, --t)
  let ключ = $state(0)

  api.наТекст(async (x) => {
    т = x; макс = x.макс ?? 600; ключ++
    await tick()
    // Размер сообщаем main после отрисовки: слой ужимается ровно под текст и не перехватывает клики вокруг плашки
    if (el) { const r = el.getBoundingClientRect(); api.размер(r.width, r.height) }
  })
</script>

{#key ключ}
  {#if т}
    <div class="p" bind:this={el} style="max-width:{макс}px">
      {#if т.сырой}
        <span class="raw">{т.сырой}</span>
      {:else}
        {#if т.схема}<span class="sx">{т.схема}</span>{/if}
        {#if т.логин}<span class="log">{слово('plate.login')}</span>{/if}
        <span class="host">{т.хост}</span><span class="path">{т.путь === '/' ? '' : т.путь}</span>
      {/if}
    </div>
  {/if}
{/key}

<style>
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { font-family: var(--font); font-size: var(--fs-12); color: var(--text); user-select: none; cursor: default; }
  /* Домен целиком и первым (flex: none нельзя — слишком длинный переносится, но не режется), обрезается только путь */
  .p { display: inline-flex; align-items: baseline; box-sizing: border-box; padding: 6px 12px; border-radius: var(--r-sm) var(--r-sm) 0 0; background: var(--bg-sunken); border: var(--bw, 1px) solid var(--line-hi); border-bottom: 0; animation: vhod var(--t) var(--ease) both; }
  @keyframes vhod { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
  .host { flex: none; max-width: 100%; overflow-wrap: anywhere; font-weight: 600; color: var(--text); }
  .path { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dim); }
  .sx { flex: none; color: var(--dim); }
  .log { flex: none; margin-right: 6px; padding: 0 6px; border-radius: var(--pill); background: color-mix(in srgb, var(--warn) 18%, transparent); color: var(--warn); font-size: var(--fs-11); }
  .raw { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dim); }
</style>
