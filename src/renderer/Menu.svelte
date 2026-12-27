<script lang="ts">
  import type { MenuApi, MenuState, MenuAction } from '../shared/ipc'
  import { featureEnabled } from '../shared/features'
  import { HEADER_HEIGHT } from '../shared/tokens'
  import { labelColor } from '../shared/color'
  import { tr } from '../shared/i18n'
  import Avatar from './Avatar.svelte'

  const silas = (window as unknown as { silasMenu: MenuApi }).silasMenu
  const MODE_UPPER = { privacy: tr('hdr.mode.privacy'), profiles: tr('hdr.mode.profiles') } as const

  // The profile list is virtualized: a row of fixed height, only the visible ones + a margin in the DOM. Three hundred avatars would otherwise take the menu down.
  // Search by name appears when there are more than ten profiles. Scrolling is our scrollbar (shared/scrollbar.ts, class js-scrollbar).
  const ROW = 44, RESERVE = 4, SEARCH_THRESHOLD = 10
  let s = $state<MenuState | null>(null)
  let request = $state('')
  let scroll = $state(0)
  let listHeight = $state(320)
  let highlighted = $state(0) // the row Enter will land on
  let list = $state<HTMLElement | undefined>()
  let field = $state<HTMLInputElement | undefined>()
  silas.onState((x) => {
    s = x; request = ''
    // on every opening: to the active profile, not to the start of the list (the user has hundreds, the active one can be anywhere)
    requestAnimationFrame(() => {
      const i = x.profiles.findIndex((p) => p.id === x.activeId); highlighted = Math.max(0, i)
      if (list) { list.scrollTop = Math.max(0, i * ROW - listHeight / 2 + ROW / 2); scroll = list.scrollTop }
      field?.focus()
    })
  })
  const matchingOnes = $derived.by(() => {
    const all = s?.profiles ?? [], q = request.trim().toLowerCase()
    return q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all
  })
  const ss = $derived(Math.max(0, Math.floor(scroll / ROW) - RESERVE))
  const by = $derived(Math.min(matchingOnes.length, Math.ceil((scroll + listHeight) / ROW) + RESERVE))
  const win = $derived(matchingOnes.slice(ss, by))
  const withSearch = $derived((s?.profiles.length ?? 0) > SEARCH_THRESHOLD)
  function showRow(i: number) {
    if (!list) return
    const top = i * ROW
    if (top < list.scrollTop) list.scrollTop = top
    else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight
    scroll = list.scrollTop
  }
  function hotkeysCall(e: KeyboardEvent) {
    if (e.key === 'Escape') { close(); return }
    if (!matchingOnes.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); highlighted = Math.min(matchingOnes.length - 1, highlighted + 1); showRow(highlighted) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlighted = Math.max(0, highlighted - 1); showRow(highlighted) }
    else if (e.key === 'Enter') { const p = matchingOnes[highlighted]; if (p) action({ type: 'switch', id: p.id }) }
  }

  const activeOne = $derived(s?.profiles.find((p) => p.id === s?.activeId))
  const close = () => silas.close()
  const action = (a: MenuAction) => silas.action(a)
  const tabsTotal = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? tr('menu.tab.one') : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? tr('menu.tab.few') : tr('menu.tab.many')}`
  // The caption of an inactive profile: mode + how many tabs are open or "sleeping" (none means it eats no RAM)
  const signature = (mode: 'privacy' | 'profiles', n: number) => `${MODE_UPPER[mode]} · ${n ? tabsTotal(n) : tr('menu.sleeping')}`
</script>

<svelte:window onkeydown={hotkeysCall} />

<!-- A backdrop over the whole window area: a click outside the menu closes it (the view itself is also whole-window and transparent). -->
<div class="backdrop" role="presentation" onmousedown={close}></div>

{#if s}
  <div class="menu" style="top:{HEADER_HEIGHT}px" role="menu">
    {#if !activeOne}
      <div class="head"><span class="text"><div class="nm">{tr('hdr.chip.none')}</div><div class="md"><span>{tr('menu.pickHint')}</span></div></span></div>
    {:else}
    <div class="head" style="--c:{labelColor(activeOne.mark, activeOne.id)}">
      <Avatar profile={activeOne} avatarsUrl={s.avatarsUrl} size={44} />
      <span class="text">
        <div class="nm">{activeOne.name}</div>
        <div class="md"><span class="tag">{MODE_UPPER[activeOne.mode]}</span><span>{activeOne.proxy ? (activeOne.proxy.type === 'vpn' ? tr('start.vpnName', { nameText: activeOne.proxy.vpn ?? '' }) : tr('menu.proxy', { host: activeOne.proxy.host })) : tr('menu.noProxy')}</span></div>
      </span>
    </div>

    <button class="item" type="button" role="menuitem" onclick={() => action({ type: 'profile-settings' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" stroke="currentColor" stroke-width="1.6"/><path d="M19.4 13.5a7.9 7.9 0 0 0 0-3l1.7-1.3-2-3.4-2 .8a7.9 7.9 0 0 0-2.6-1.5L14.2 3h-4l-.3 2.1a7.9 7.9 0 0 0-2.6 1.5l-2-.8-2 3.4 1.7 1.3a7.9 7.9 0 0 0 0 3L3.3 15l2 3.4 2-.8a7.9 7.9 0 0 0 2.6 1.5l.3 2.1h4l.3-2.1a7.9 7.9 0 0 0 2.6-1.5l2 .8 2-3.4-1.7-1.3z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
      <span class="column"><span class="nm">{tr('menu.profileSettings')}</span><span class="pod">{tr('menu.profileSettingsSub')}</span></span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>

    {/if}
    <div class="section"></div>
    <div class="heading">{tr('menu.profilesTitle')}{#if s.profiles.length > 1}{' · '}{request.trim() ? tr('menu.xofy', { a: matchingOnes.length, b: s.profiles.length }) : s.profiles.length}{/if}</div>
    {#if withSearch}
      <input class="search" bind:this={field} bind:value={request} oninput={() => { highlighted = 0; if (list) { list.scrollTop = 0; scroll = 0 } }} placeholder={tr('menu.search')} spellcheck="false" autocomplete="off" />
    {/if}

    <div class="spisok js-strip" bind:this={list} bind:clientHeight={listHeight} onscroll={() => { if (list) scroll = list.scrollTop }}>
      <div class="space" style="height:{matchingOnes.length * ROW}px">
        {#each win as p, k (p.id)}
          {@const i = ss + k}
          {@const inOther = s.elsewhere.includes(p.id)}
          <div class="row" style="top:{i * ROW}px; height:{ROW}px">
            <button class="item" class:on={p.id === s.activeId} class:kb={i === highlighted && withSearch} type="button" role="menuitem" style="--c:{labelColor(p.mark, p.id)}" aria-current={p.id === s.activeId ? 'true' : undefined} title={p.id === s.activeId ? undefined : tr('menu.shiftHint')} onclick={(e) => action({ type: e.shiftKey && p.id !== s.activeId && !inOther ? 'new-window' : 'switch', id: p.id })}>
              <Avatar profile={p} avatarsUrl={s.avatarsUrl} size={22} />
              <span class="column"><span class="nm">{p.name}</span>{#if p.id === s.activeId}<span class="pod">{tr('menu.here')}</span>{:else}<span class="pod">{inOther ? tr('menu.inOtherWindow') : signature(p.mode, s.tabs[p.id] ?? 0)}</span>{/if}</span>
              {#if p.id === s.activeId}<svg class="check" viewBox="0 0 16 16" fill="none"><path d="M3 8.5 6.3 12 13 4.8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>{/if}
            </button>
            {#if p.id !== s.activeId && !inOther}
              <button class="inWindow" type="button" title={tr('menu.newWindow')} aria-label={tr('menu.openInNewWindowAria', { name: p.name })} onclick={() => action({ type: 'new-window', id: p.id })}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5.5" width="13" height="13" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M13 3.5h7.5V11M20.5 3.5l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
            {/if}
          </div>
        {/each}
      </div>
      {#if !matchingOnes.length}<div class="empty">{tr('common.nothing')}</div>{/if}
    </div>
    <button class="item new" type="button" role="menuitem" onclick={() => action({ type: 'new-profile' })}>
      <span class="frame">+</span><span class="nm">{tr('menu.newProfile')}</span>
    </button>
    <!-- One-time profile: one visit, after which nothing remains: on exit it is deleted entirely.
         It stands next to "new profile", because one chooses between them. -->
    <button class="item new" type="button" role="menuitem" title={tr('menu.oneOffTip')} onclick={() => action({ type: 'one-off' })}>
      <span class="frame">1</span><span class="nm">{tr('menu.oneOff')}</span>
    </button>

    <div class="section"></div>

    <button class="item" type="button" role="menuitem" onclick={() => action({ type: 'all-profiles' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="3.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="2" stroke="currentColor" stroke-width="1.6"/></svg>
      <span class="nm">{tr('menu.all')}</span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <!-- The AI panel: the user signs in to claude.ai and chatgpt.com themselves, on the sites themselves, in this same profile. We ask no keys. -->
    {#if (['claude', 'gpt', 'agent'] as const).some((id) => featureEnabled(s.features, id))}
    <button class="item" type="button" role="menuitem" onclick={() => action({ type: 'ai-panel' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 5.5h16v10H12l-4 3.5v-3.5H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      <span class="nm">{tr('menu.ai')}</span>
      <span class="kl">Ctrl+Shift+A</span>
    </button>
    {/if}
    <button class="item" type="button" role="menuitem" onclick={() => action({ type: 'silas-settings' })}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="16" cy="7" r="2.3" stroke="currentColor" stroke-width="1.7"/><circle cx="8" cy="17" r="2.3" stroke="currentColor" stroke-width="1.7"/></svg>
      <span class="nm">{tr('menu.silasSettings')}</span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
  </div>
{/if}

<style>
  /* The page is transparent: the view lies over the tab, any background would fill the site under it. */
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-14); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  .backdrop { position: fixed; inset: 0; }

  /* The menu itself (design/proba-menu.html). The opening animation is as in the probe: opacity + translateY(-6px) + scale(.97), origin top right, --t. */
  .menu { position: fixed; right: 12px; width: 304px; padding: 8px; display: flex; flex-direction: column; max-height: calc(100vh - 90px); box-sizing: border-box; border-radius: var(--r-lg); background: color-mix(in srgb, var(--bg-sunken) 92%, transparent); backdrop-filter: blur(22px);
    border: 1px solid var(--line-hi); box-shadow: var(--shadow-menu);
    transform-origin: top right; animation: popup var(--t) var(--ease) both; }
  @keyframes popup { from { opacity: 0; transform: translateY(-6px) scale(0.97); } to { opacity: 1; transform: none; } }

  .head { display: flex; align-items: center; gap: 12px; padding: 12px 12px 14px; }
  .head .text { min-width: 0; }
  .head .nm { font-weight: 600; font-size: var(--fs-15); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head .md { display: flex; align-items: center; gap: 6px; margin-top: 3px; color: var(--dim); font-size: var(--fs-11); }
  .tag { padding: 2px 8px; border-radius: var(--pill); background: var(--glass); border: 1px solid var(--line); font-size: var(--fs-10); letter-spacing: 0.04em; color: var(--dim); }

  .menu > * { flex: none; }
  .spisok { flex: 1 1 auto !important; min-height: 0; overflow-y: auto; overscroll-behavior: contain; position: relative; margin: 0 -2px; }
  .space { position: relative; }
  .row { position: absolute; left: 0; right: 0; box-sizing: border-box; }
  .row .item { height: 100%; box-sizing: border-box; }
  /* The active row is visible BEFORE pressing: pressing changes the whole set of tabs. The edge and tint in the mark color + a notch on the left + a check on the right. */
  .item.on { background: color-mix(in srgb, var(--c) 13%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 48%, transparent); }
  .inWindow { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: var(--r-sm); background: transparent; color: var(--dim); cursor: pointer; opacity: 0.7; transition: opacity var(--t-tap) var(--ease), background var(--t-tap) var(--ease); }
  /* ALWAYS VISIBLE. Before, it appeared only on hover, and the user did not find that profiles can be held in
     several windows at once (complaint 2026-12-03: "I can only switch"). */
  .row:hover .inWindow, .inWindow:focus-visible { opacity: 1; }
  .inWindow:hover { background: var(--glass-hi); color: var(--text); }
  .item.kb { background: var(--glass); }
  .empty { padding: 18px 12px; text-align: center; color: var(--dim-2); font-size: var(--fs-12); }
  .search { height: 32px; margin: 0 4px 6px; padding: 0 14px; border-radius: var(--pill); border: var(--bw, 1px) solid var(--line); background: var(--glass); color: var(--text); font: inherit; font-size: var(--fs-12); outline: none; user-select: text; }
  .search:focus { border-color: var(--ring); box-shadow: 0 0 0 3px var(--ring-soft); }
  .search::placeholder { color: var(--dim-2); }
  .section { height: 1px; background: var(--line); margin: 4px 8px; }
  .heading { padding: 10px 12px 6px; color: var(--dim-2); font-size: var(--fs-10); letter-spacing: 0.16em; text-transform: uppercase; }

  .item { position: relative; display: flex; align-items: center; gap: 11px; width: 100%; padding: 9px 12px; border: 0; border-radius: var(--r); background: none; color: var(--text); text-align: left; cursor: pointer;
    transition: background var(--t-tap) var(--ease); }
  .item:hover { background: var(--glass); }
  .item:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ring-soft); }
  .nm { flex: 1; min-width: 0; font-size: var(--fs-13); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* The shortcut in a menu item: quieter than the name, as in Chrome: the user memorizes it along the way */
  .kl { flex: none; color: var(--dim-2); font-size: var(--fs-11); letter-spacing: .02em; }
  .pod { font-size: var(--fs-10); color: var(--dim-2); margin-top: 2px; }
  .item svg { color: var(--dim); flex: 0 0 auto; }
  .item:hover svg { color: var(--text); }
  /* The active profile: a thin colored notch on the left (the mark color), a chrome check on the right */
  .item.on::before { content: ''; position: absolute; left: 3px; top: 50%; transform: translateY(-50%); width: 2px; height: 20px; border-radius: var(--r-xs); background: var(--c); }
  .check { width: 16px; height: 16px; flex: 0 0 auto; }
  .check path { stroke: var(--steel-hi); }
  .new .frame { display: grid; place-items: center; width: 22px; height: 22px; flex: 0 0 auto; border-radius: 50%; border: 1px dashed color-mix(in srgb, var(--text) 30%, transparent); color: var(--dim); font-size: var(--fs-13); }
  .column { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .column .nm { flex: none; }
</style>