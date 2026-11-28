<script lang="ts">
  import type { КонтекстAPI, СостояниеКонтекста } from '../shared/ipc'
  import { цветМетки } from '../shared/color'
  import { слово } from '../shared/i18n'

  const api = (window as unknown as { silasCtx: КонтекстAPI }).silasCtx
  const ПОРОГ_ПОИСКА = 10, ОТСТУП = 6

  let s = $state<СостояниеКонтекста | null>(null)
  let меню = $state<HTMLElement | undefined>()
  let подменю = $state<HTMLElement | undefined>()
  let поз = $state({ left: 0, top: 0, готово: false })
  let подпоз = $state({ left: 0, top: 0 })
  let подОткрыто = $state(false)
  let запрос = $state('')

  api.наСостояние((x) => { s = x; подОткрыто = false; запрос = ''; поз = { left: x.x, top: x.y, готово: false }; requestAnimationFrame(разместить) })

  // Открывается у курсора; у края окна переворачивается (влево / вверх), чтобы не вылезать. Окно слоя = всё окно, шапка не режет.
  function разместить() {
    if (!s || !меню) return
    // анимация появления без scale (только opacity и сдвиг): иначе размер во время анимации занижен и меню вставало бы не вплотную
    const { width: w, height: h } = меню.getBoundingClientRect()
    let left = s.x, top = s.y
    if (left + w > innerWidth - ОТСТУП) left = Math.max(ОТСТУП, s.x - w)
    if (top + h > innerHeight - ОТСТУП) top = Math.max(ОТСТУП, s.y - h)
    поз = { left, top, готово: true }
  }
  // Подменю профилей: справа от меню, нет места — слева; по вертикали прижимается к низу окна
  function разместитьПодменю() {
    if (!меню || !подменю) return
    const ml = поз.left, mt = поз.top, mr = ml + меню.getBoundingClientRect().width, { width: pw, height: ph } = подменю.getBoundingClientRect()
    const left = mr + pw + ОТСТУП <= innerWidth ? mr - 2 : Math.max(ОТСТУП, ml - pw + 2)
    const top = Math.min(Math.max(ОТСТУП, mt), Math.max(ОТСТУП, innerHeight - ph - ОТСТУП))
    подпоз = { left, top }
  }
  function открытьПодменю() { подОткрыто = true; requestAnimationFrame(разместитьПодменю) }

  const профилиПодходящие = $derived.by(() => {
    const q = запрос.trim().toLowerCase(), все = s?.профили ?? []
    return (q ? все.filter((p) => p.name.toLowerCase().includes(q)) : все).slice(0, 300)
  })
  const закрыть = () => api.закрыть()
  const выбрать = (id: string) => { if (id === 'link-other-profile') { открытьПодменю(); return } api.действие(id) }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && закрыть()} onblur={закрыть} />

<!-- Подложка на всю область окна: клик мимо, правый клик, колесо закрывают меню; после закрытия слой убирается целиком -->
<div class="podlozhka" role="presentation" onmousedown={закрыть} oncontextmenu={(e) => { e.preventDefault(); закрыть() }} onwheel={закрыть}></div>

{#if s}
  <div class="menu" bind:this={меню} style="left:{поз.left}px; top:{поз.top}px; visibility:{поз.готово ? 'visible' : 'hidden'}" role="menu" onmouseleave={() => {}}>
    {#each s.пункты as п, i (i)}
      {#if п.разделитель}
        <div class="razdel"></div>
      {:else}
        <button class="punkt" class:podmenu={п.подменю} class:open={п.подменю && подОткрыто} type="button" role="menuitem" disabled={!п.включён}
          onmouseenter={() => { if (п.подменю && п.включён) открытьПодменю(); else if (!п.подменю) подОткрыто = false }}
          onclick={() => выбрать(п.id)}>
          <span class="t">{п.текст}</span>
          {#if п.подменю}<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>{/if}
        </button>
      {/if}
    {/each}
  </div>

  {#if подОткрыто}
    <div class="menu pod" bind:this={подменю} style="left:{подпоз.left}px; top:{подпоз.top}px" role="menu">
      <div class="zag">{слово('ctx.openIn')}</div>
      {#if s.профили.length > ПОРОГ_ПОИСКА}
        <input class="poisk" bind:value={запрос} placeholder={слово('ctx.findProfile')} spellcheck="false" autocomplete="off" />
      {/if}
      <div class="spisok js-polosa">
        {#each профилиПодходящие as p (p.id)}
          <button class="punkt" type="button" role="menuitem" style="--c:{цветМетки(p.metka, p.id)}" onclick={() => api.действие('open-in-profile', p.id)}>
            <span class="tochka"></span>
            <span class="t">{p.name}</span>
            {#if p.вДругомОкне}<span class="hint">{слово('ctx.otherWindow')}</span>{/if}
          </button>
        {/each}
        {#if !профилиПодходящие.length}<div class="pusto">{слово('common.nothing')}</div>{/if}
      </div>
    </div>
  {/if}
{/if}

<style>
  /* Слой прозрачный: view лежит поверх вкладки, любой фон залил бы сайт под ним. */
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  .podlozhka { position: fixed; inset: 0; }
  .menu { position: fixed; min-width: 232px; max-width: 320px; padding: 6px; border-radius: var(--r-lg); background: color-mix(in srgb, var(--bg-sunken) 94%, transparent); backdrop-filter: blur(22px);
    border: 1px solid var(--line-hi); box-shadow: var(--shadow-menu); animation: vsplyt var(--t) var(--ease) both; }
  @keyframes vsplyt { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
  .razdel { height: 1px; background: var(--line); margin: 5px 8px; }
  .punkt { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 12px; border: 0; border-radius: var(--r); background: none; color: var(--text); text-align: left; cursor: pointer; transition: background var(--t-tap) var(--ease); }
  .punkt:hover:not(:disabled), .punkt.open { background: var(--glass-hi); }
  .punkt:disabled { color: var(--dim-2); cursor: default; }
  .punkt:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ring-soft); }
  .t { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .punkt svg { flex: none; color: var(--dim); }
  .pod { width: 250px; min-width: 0; max-width: none; } /* фиксированная ширина: положение подменю считается по ней и не уплывает после отрисовки списка */
  .zag { padding: 6px 12px 4px; color: var(--dim-2); font-size: var(--fs-10); letter-spacing: 0.14em; text-transform: uppercase; }
  .spisok { max-height: 288px; overflow-y: auto; overscroll-behavior: contain; position: relative; }
  .tochka { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--c); box-shadow: 0 0 8px -1px var(--c); }
  .hint { flex: none; color: var(--dim-2); font-size: var(--fs-10); }
  .pusto { padding: 12px; text-align: center; color: var(--dim-2); font-size: var(--fs-12); }
  .poisk { width: calc(100% - 8px); height: 30px; margin: 2px 4px 6px; padding: 0 12px; box-sizing: border-box; border-radius: var(--pill); border: 1px solid var(--line); background: var(--glass); color: var(--text); font: inherit; font-size: var(--fs-12); outline: none; user-select: text; }
  .poisk:focus { border-color: var(--ring); box-shadow: 0 0 0 3px var(--ring-soft); }
</style>
