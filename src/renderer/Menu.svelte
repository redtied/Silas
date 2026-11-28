<script lang="ts">
  import type { МенюAPI, СостояниеМеню, ДействиеМеню } from '../shared/ipc'
  import { ВЫСОТА_ШАПКИ } from '../shared/tokens'
  import { цветМетки } from '../shared/color'
  import { слово } from '../shared/i18n'
  import Ava from './Ava.svelte'

  const silas = (window as unknown as { silasMenu: МенюAPI }).silasMenu
  const РЕЖИМ = { privatnost: слово('hdr.mode.privatnost'), profili: слово('hdr.mode.profili') } as const

  // Список профилей виртуализирован: строка фиксированной высоты, в DOM только видимые + запас. Триста аватарок иначе положили бы меню.
  // Поиск по имени появляется, когда профилей больше десяти. Прокрутка — наш ползунок (shared/polzunok.ts, класс js-polosa).
  const СТРОКА = 44, ЗАПАС = 4, ПОРОГ_ПОИСКА = 10
  let s = $state<СостояниеМеню | null>(null)
  let запрос = $state('')
  let прокрутка = $state(0)
  let высотаСписка = $state(320)
  let подсвечен = $state(0) // строка, на которую встанет Enter
  let список = $state<HTMLElement | undefined>()
  let поле = $state<HTMLInputElement | undefined>()
  silas.наСостояние((x) => {
    s = x; запрос = ''
    // при каждом открытии: к активному профилю, а не к началу списка (у человека их сотни, активный может быть где угодно)
    requestAnimationFrame(() => {
      const i = x.profiles.findIndex((p) => p.id === x.activeId); подсвечен = Math.max(0, i)
      if (список) { список.scrollTop = Math.max(0, i * СТРОКА - высотаСписка / 2 + СТРОКА / 2); прокрутка = список.scrollTop }
      поле?.focus()
    })
  })
  const подходящие = $derived.by(() => {
    const все = s?.profiles ?? [], q = запрос.trim().toLowerCase()
    return q ? все.filter((p) => p.name.toLowerCase().includes(q)) : все
  })
  const с = $derived(Math.max(0, Math.floor(прокрутка / СТРОКА) - ЗАПАС))
  const по = $derived(Math.min(подходящие.length, Math.ceil((прокрутка + высотаСписка) / СТРОКА) + ЗАПАС))
  const окно = $derived(подходящие.slice(с, по))
  const сПоиском = $derived((s?.profiles.length ?? 0) > ПОРОГ_ПОИСКА)
  function показатьСтроку(i: number) {
    if (!список) return
    const верх = i * СТРОКА
    if (верх < список.scrollTop) список.scrollTop = верх
    else if (верх + СТРОКА > список.scrollTop + список.clientHeight) список.scrollTop = верх + СТРОКА - список.clientHeight
    прокрутка = список.scrollTop
  }
  function клавиши(e: KeyboardEvent) {
    if (e.key === 'Escape') { закрыть(); return }
    if (!подходящие.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); подсвечен = Math.min(подходящие.length - 1, подсвечен + 1); показатьСтроку(подсвечен) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); подсвечен = Math.max(0, подсвечен - 1); показатьСтроку(подсвечен) }
    else if (e.key === 'Enter') { const p = подходящие[подсвечен]; if (p) действие({ type: 'switch', id: p.id }) }
  }

  const активный = $derived(s?.profiles.find((p) => p.id === s?.activeId))
  const закрыть = () => silas.закрыть()
  const действие = (a: ДействиеМеню) => silas.действие(a)
  const вкладок = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? слово('menu.tab.one') : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? слово('menu.tab.few') : слово('menu.tab.many')}`
  // Подпись неактивного профиля: режим + сколько открыто вкладок или «спит» (нет ни одной — RAM не ест)
  const подпись = (режим: 'privatnost' | 'profili', n: number) => `${РЕЖИМ[режим]} · ${n ? вкладок(n) : слово('menu.sleeping')}`
</script>

<svelte:window onkeydown={клавиши} />

<!-- Подложка на всю область окна: клик мимо меню закрывает его (сам view тоже на всё окно и прозрачный). -->
<div class="podlozhka" role="presentation" onmousedown={закрыть}></div>

{#if s}
  <div class="menu" style="top:{ВЫСОТА_ШАПКИ}px" role="menu">
    {#if !активный}
      <div class="golova"><span class="tekst"><div class="nm">{слово('hdr.chip.none')}</div><div class="md"><span>{слово('menu.pickHint')}</span></div></span></div>
    {:else}
    <div class="golova" style="--c:{цветМетки(активный.metka, активный.id)}">
      <Ava профиль={активный} avatarsUrl={s.avatarsUrl} размер={44} />
      <span class="tekst">
        <div class="nm">{активный.name}</div>
        <div class="md"><span class="tag">{РЕЖИМ[активный.mode]}</span><span>{активный.proxy ? слово('menu.proxy', { host: активный.proxy.host }) : слово('menu.noProxy')}</span></div>
      </span>
    </div>

    <button class="punkt" type="button" role="menuitem" onclick={() => действие({ type: 'profile-settings' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" stroke="currentColor" stroke-width="1.6"/><path d="M19.4 13.5a7.9 7.9 0 0 0 0-3l1.7-1.3-2-3.4-2 .8a7.9 7.9 0 0 0-2.6-1.5L14.2 3h-4l-.3 2.1a7.9 7.9 0 0 0-2.6 1.5l-2-.8-2 3.4 1.7 1.3a7.9 7.9 0 0 0 0 3L3.3 15l2 3.4 2-.8a7.9 7.9 0 0 0 2.6 1.5l.3 2.1h4l.3-2.1a7.9 7.9 0 0 0 2.6-1.5l2 .8 2-3.4-1.7-1.3z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
      <span class="stolbik"><span class="nm">{слово('menu.profileSettings')}</span><span class="pod">{слово('menu.profileSettingsSub')}</span></span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>

    {/if}
    <div class="razdel"></div>
    <div class="zagolovok">{слово('menu.profilesTitle')}{#if s.profiles.length > 1}{' · '}{запрос.trim() ? слово('menu.xofy', { a: подходящие.length, b: s.profiles.length }) : s.profiles.length}{/if}</div>
    {#if сПоиском}
      <input class="poisk" bind:this={поле} bind:value={запрос} oninput={() => { подсвечен = 0; if (список) { список.scrollTop = 0; прокрутка = 0 } }} placeholder={слово('menu.search')} spellcheck="false" autocomplete="off" />
    {/if}

    <div class="spisok js-polosa" bind:this={список} bind:clientHeight={высотаСписка} onscroll={() => { if (список) прокрутка = список.scrollTop }}>
      <div class="prostor" style="height:{подходящие.length * СТРОКА}px">
        {#each окно as p, k (p.id)}
          {@const i = с + k}
          {@const вДругом = s.elsewhere.includes(p.id)}
          <div class="stroka" style="top:{i * СТРОКА}px; height:{СТРОКА}px">
            <button class="punkt" class:on={p.id === s.activeId} class:kb={i === подсвечен && сПоиском} type="button" role="menuitem" style="--c:{цветМетки(p.metka, p.id)}" aria-current={p.id === s.activeId ? 'true' : undefined} onclick={() => действие({ type: 'switch', id: p.id })}>
              <Ava профиль={p} avatarsUrl={s.avatarsUrl} размер={22} />
              <span class="stolbik"><span class="nm">{p.name}</span>{#if p.id === s.activeId}<span class="pod">{слово('menu.here')}</span>{:else}<span class="pod">{вДругом ? слово('menu.inOtherWindow') : подпись(p.mode, s.tabs[p.id] ?? 0)}</span>{/if}</span>
              {#if p.id === s.activeId}<svg class="galka" viewBox="0 0 16 16" fill="none"><path d="M3 8.5 6.3 12 13 4.8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>{/if}
            </button>
            {#if p.id !== s.activeId && !вДругом}
              <button class="vokno" type="button" title={слово('menu.newWindow')} aria-label={слово('menu.openInNewWindowAria', { name: p.name })} onclick={() => действие({ type: 'new-window', id: p.id })}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5.5" width="13" height="13" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M13 3.5h7.5V11M20.5 3.5l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
            {/if}
          </div>
        {/each}
      </div>
      {#if !подходящие.length}<div class="pusto">{слово('common.nothing')}</div>{/if}
    </div>
    <button class="punkt novyy" type="button" role="menuitem" onclick={() => действие({ type: 'new-profile' })}>
      <span class="ramka">+</span><span class="nm">{слово('menu.newProfile')}</span>
    </button>
    <!-- Разовый профиль: один заход, после которого не остаётся ничего — при выходе он удаляется целиком.
         Стоит рядом с «новым профилем», потому что выбирают между ними. -->
    <button class="punkt novyy" type="button" role="menuitem" title={слово('menu.oneOffTip')} onclick={() => действие({ type: 'one-off' })}>
      <span class="ramka">1</span><span class="nm">{слово('menu.oneOff')}</span>
    </button>

    <div class="razdel"></div>

    <button class="punkt" type="button" role="menuitem" onclick={() => действие({ type: 'all-profiles' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="3.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/></svg>
      <span class="nm">{слово('menu.all')}</span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <!-- Панель ИИ: вход на claude.ai и chatgpt.com человек делает сам, на самих сайтах, в этом же профиле. Ключей не спрашиваем. -->
    <button class="punkt" type="button" role="menuitem" onclick={() => действие({ type: 'ai-panel' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 5.5h16v10H12l-4 3.5v-3.5H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      <span class="nm">{слово('menu.ai')}</span>
      <span class="kl">Ctrl+Shift+A</span>
    </button>
    <button class="punkt" type="button" role="menuitem" onclick={() => действие({ type: 'silas-settings' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="16" cy="7" r="2.3" stroke="currentColor" stroke-width="1.7"/><circle cx="8" cy="17" r="2.3" stroke="currentColor" stroke-width="1.7"/></svg>
      <span class="nm">{слово('menu.silasSettings')}</span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
  </div>
{/if}

<style>
  /* Страница прозрачная: view лежит поверх вкладки, любой фон залил бы сайт под ним. */
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-14); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  .podlozhka { position: fixed; inset: 0; }

  /* Само меню (design/proba-menu.html). Анимация открытия — как в пробнике: opacity + translateY(-6px) + scale(.97), origin top right, --t. */
  .menu { position: fixed; right: 12px; width: 304px; padding: 8px; display: flex; flex-direction: column; max-height: calc(100vh - 90px); box-sizing: border-box; border-radius: var(--r-lg); background: color-mix(in srgb, var(--bg-sunken) 92%, transparent); backdrop-filter: blur(22px);
    border: 1px solid var(--line-hi); box-shadow: var(--shadow-menu);
    transform-origin: top right; animation: vsplyt var(--t) var(--ease) both; }
  @keyframes vsplyt { from { opacity: 0; transform: translateY(-6px) scale(0.97); } to { opacity: 1; transform: none; } }

  .golova { display: flex; align-items: center; gap: 12px; padding: 12px 12px 14px; }
  .golova .tekst { min-width: 0; }
  .golova .nm { font-weight: 600; font-size: var(--fs-15); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .golova .md { display: flex; align-items: center; gap: 6px; margin-top: 3px; color: var(--dim); font-size: var(--fs-11); }
  .tag { padding: 2px 8px; border-radius: var(--pill); background: var(--glass); border: 1px solid var(--line); font-size: var(--fs-10); letter-spacing: 0.04em; color: var(--dim); }

  .menu > * { flex: none; }
  .spisok { flex: 1 1 auto !important; min-height: 0; overflow-y: auto; overscroll-behavior: contain; position: relative; margin: 0 -2px; }
  .prostor { position: relative; }
  .stroka { position: absolute; left: 0; right: 0; box-sizing: border-box; }
  .stroka .punkt { height: 100%; box-sizing: border-box; }
  /* Активная строка видна ДО нажатия: нажатие меняет весь набор вкладок. Кромка и подкраска цветом метки + засечка слева + галочка справа. */
  .punkt.on { background: color-mix(in srgb, var(--c) 13%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 48%, transparent); }
  .vokno { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: var(--r-sm); background: transparent; color: var(--dim); cursor: pointer; opacity: 0; transition: opacity var(--t-tap) var(--ease), background var(--t-tap) var(--ease); }
  .stroka:hover .vokno, .vokno:focus-visible { opacity: 1; }
  .vokno:hover { background: var(--glass-hi); color: var(--text); }
  .punkt.kb { background: var(--glass); }
  .pusto { padding: 18px 12px; text-align: center; color: var(--dim-2); font-size: var(--fs-12); }
  .poisk { height: 32px; margin: 0 4px 6px; padding: 0 14px; border-radius: var(--pill); border: var(--bw, 1px) solid var(--line); background: var(--glass); color: var(--text); font: inherit; font-size: var(--fs-12); outline: none; user-select: text; }
  .poisk:focus { border-color: var(--ring); box-shadow: 0 0 0 3px var(--ring-soft); }
  .poisk::placeholder { color: var(--dim-2); }
  .razdel { height: 1px; background: var(--line); margin: 4px 8px; }
  .zagolovok { padding: 10px 12px 6px; color: var(--dim-2); font-size: var(--fs-10); letter-spacing: 0.16em; text-transform: uppercase; }

  .punkt { position: relative; display: flex; align-items: center; gap: 11px; width: 100%; padding: 9px 12px; border: 0; border-radius: var(--r); background: none; color: var(--text); text-align: left; cursor: pointer;
    transition: background var(--t-tap) var(--ease); }
  .punkt:hover { background: var(--glass); }
  .punkt:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ring-soft); }
  .nm { flex: 1; min-width: 0; font-size: var(--fs-13); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* Сочетание клавиш в пункте меню: тише названия, как в хроме — человек заодно его и запоминает */
  .kl { flex: none; color: var(--dim-2); font-size: var(--fs-11); letter-spacing: .02em; }
  .pod { font-size: var(--fs-10); color: var(--dim-2); margin-top: 2px; }
  .punkt svg { color: var(--dim); flex: 0 0 auto; }
  .punkt:hover svg { color: var(--text); }
  /* Активный профиль: слева тонкая цветная засечка (цвет метки), галочка справа хромом */
  .punkt.on::before { content: ''; position: absolute; left: 3px; top: 50%; transform: translateY(-50%); width: 2px; height: 20px; border-radius: var(--r-xs); background: var(--c); }
  .galka { width: 16px; height: 16px; flex: 0 0 auto; }
  .galka path { stroke: var(--steel-hi); }
  .novyy .ramka { display: grid; place-items: center; width: 22px; height: 22px; flex: 0 0 auto; border-radius: 50%; border: 1px dashed color-mix(in srgb, var(--text) 30%, transparent); color: var(--dim); font-size: var(--fs-13); }
  .stolbik { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .stolbik .nm { flex: none; }
</style>