<script lang="ts">
  import type { ContextApi, ContextItem, ContextState } from '../shared/ipc'
  import { labelColor } from '../shared/color'
  import { tr } from '../shared/i18n'
  import { navigationIndex } from '../shared/ui-navigation'
  import { tick } from 'svelte'

  const api = (window as unknown as { silasCtx: ContextApi }).silasCtx
  const SEARCH_THRESHOLD = 10, INDENT = 6

  let s = $state<ContextState | null>(null)
  let menu = $state<HTMLElement | undefined>()
  let submenu = $state<HTMLElement | undefined>()
  let pos = $state({ left: 0, top: 0, done: false })
  let subpos = $state({ left: 0, top: 0 })
  let underOpened = $state(false)
  let request = $state('')

  api.onState((x) => {
    const my = ++generation; closing = false; s = x; shutSubmenu(); pos = { left: x.x, top: x.y, done: false }
    requestAnimationFrame(() => { if (my !== generation) return; place2(); void tick().then(() => { if (my === generation && !closing) focusFirst(menu) }) })
  })

  // Opens at the cursor; at the window edge it flips (left / up) so as not to spill out. The layer window = the whole window, the header does not cut it.
  function place2() {
    if (!s || !menu) return
    // the appearance animation without scale (only opacity and shift): otherwise the size is understated during the animation and the menu would not sit flush
    const { width: w, height: h } = menu.getBoundingClientRect()
    let left = s.x, top = s.y
    if (left + w > innerWidth - INDENT) left = Math.max(INDENT, s.x - w)
    if (top + h > innerHeight - INDENT) top = Math.max(INDENT, s.y - h)
    pos = { left: Math.max(INDENT, Math.min(left, innerWidth - w - INDENT)), top: Math.max(INDENT, Math.min(top, innerHeight - h - INDENT)), done: true }
  }
  // The profile submenu: to the right of the menu, if there is no room to the left; vertically it presses to the bottom of the window
  function placeSubmenu() {
    if (!menu || !submenu) return
    const ml = pos.left, mt = pos.top, mr = ml + menu.getBoundingClientRect().width, { width: pw, height: ph } = submenu.getBoundingClientRect()
    const left = mr + pw + INDENT <= innerWidth ? mr - 2 : Math.max(INDENT, ml - pw + 2)
    const top = Math.min(Math.max(INDENT, mt), Math.max(INDENT, innerHeight - ph - INDENT))
    subpos = { left: Math.max(INDENT, Math.min(left, innerWidth - pw - INDENT)), top }
  }


  const matchingProfiles = $derived.by(() => {
    const q = request.trim().toLowerCase(), all = s?.profiles ?? []
    return (q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all).slice(0, 300)
  })
  let owner: HTMLButtonElement | null = null
  let closing = false
  let generation = 0

  const enabled = (root: HTMLElement | undefined) => root ? [...root.querySelectorAll<HTMLButtonElement>('button[role=menuitem]:not(:disabled)')] : []
  const focusFirst = (root: HTMLElement | undefined) => { (enabled(root)[0] ?? root)?.focus({ preventScroll: true }) }
  function shutSubmenu(restoreFocus = false) {
    underOpened = false; request = ''
    const trigger = owner; owner = null
    if (restoreFocus) trigger?.focus({ preventScroll: true })
  }
  function openSubmenu(trigger: HTMLButtonElement, keyboard = false) {
    if (closing || trigger.disabled) return
    owner = trigger
    underOpened = true
    const my = generation
    requestAnimationFrame(() => {
      if (my !== generation || !underOpened || owner !== trigger) return
      placeSubmenu()
      if (keyboard) (submenu?.querySelector<HTMLInputElement>('input') ?? enabled(submenu)[0] ?? submenu)?.focus()
    })
  }
  function menuKey(e: KeyboardEvent, isSubmenu = false) {
    if (closing || e.altKey || e.ctrlKey || e.metaKey) return
    const root = isSubmenu ? submenu : menu
    const target = e.target
    const typing = target instanceof HTMLInputElement
    const buttons = enabled(root)
    if (isSubmenu && e.key === 'ArrowLeft' && !typing) { e.preventDefault(); e.stopPropagation(); shutSubmenu(true); return }
    if (!isSubmenu && e.key === 'ArrowRight' && target instanceof HTMLButtonElement && target.dataset.submenu === 'true') {
      e.preventDefault(); e.stopPropagation(); openSubmenu(target, true); return
    }
    if (typing && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const next = navigationIndex(buttons.length, buttons.indexOf(target as HTMLButtonElement), e.key, 'vertical')
    if (next === null) return
    e.preventDefault(); e.stopPropagation(); buttons[next]?.focus()
  }
  const close = () => { if (!closing) { closing = true; api.close() } }
  function invoke(id: string, profile?: number) {
    if (closing) return
    closing = true
    api.action(id, profile)
  }
  function select(item: ContextItem, e: MouseEvent) {
    if (!item.enabled || closing) return
    if (item.submenu) { openSubmenu(e.currentTarget as HTMLButtonElement, true); return }
    invoke(item.id)
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && close()} onblur={close} />

<!-- A backdrop over the whole window area: a click outside, a right click and the wheel close the menu; after closing the layer is removed entirely -->
<div class="backdrop" role="presentation" onmousedown={close} oncontextmenu={(e) => { e.preventDefault(); close() }} onwheel={close}></div>

{#if s}
  <div class="menu" bind:this={menu} style="left:{pos.left}px; top:{pos.top}px; visibility:{pos.done ? 'visible' : 'hidden'}" role="menu" tabindex="-1" onkeydown={(e) => menuKey(e)}>
    {#each s.items as pp, i (i)}
      {#if pp.separator}
        <div class="section"></div>
      {:else}
        <button class="item" class:submenu={pp.submenu} class:open={pp.submenu && underOpened} type="button" role="menuitem" disabled={!pp.enabled} data-submenu={pp.submenu ? 'true' : undefined} aria-haspopup={pp.submenu ? 'menu' : undefined} aria-expanded={pp.submenu ? underOpened : undefined}
          onfocus={() => { if (!pp.submenu) shutSubmenu() }}
          onmouseenter={(e) => { if (pp.submenu && pp.enabled) openSubmenu(e.currentTarget); else if (!pp.submenu) shutSubmenu() }}
          onclick={(e) => select(pp, e)}>
          <span class="t">{pp.text}</span>
          {#if pp.submenu}<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>{/if}
        </button>
      {/if}
    {/each}
  </div>

  {#if underOpened}
    <div class="menu pod" bind:this={submenu} style="left:{subpos.left}px; top:{subpos.top}px" role="menu" tabindex="-1" aria-label={tr('ctx.openIn')} onkeydown={(e) => menuKey(e, true)}>
      <div class="heading">{tr('ctx.openIn')}</div>
      {#if s.profiles.length > SEARCH_THRESHOLD}
        <input class="search" bind:value={request} aria-label={tr('ctx.findProfile')} placeholder={tr('ctx.findProfile')} spellcheck="false" autocomplete="off" />
      {/if}
      <div class="spisok js-strip">
        {#each matchingProfiles as p (p.id)}
          <button class="item" type="button" role="menuitem" style="--c:{labelColor(p.mark, p.id)}" onclick={() => invoke('open-in-profile', p.id)}>
            <span class="dot"></span>
            <span class="t">{p.name}</span>
            {#if p.inOtherWindow}<span class="hint">{tr('ctx.otherWindow')}</span>{/if}
          </button>
        {/each}
        {#if !matchingProfiles.length}<div class="empty">{tr('common.nothing')}</div>{/if}
      </div>
    </div>
  {/if}
{/if}

<style>
  /* The layer is transparent: the view lies over the tab, any background would fill the site under it. */
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  .backdrop { position: fixed; inset: 0; }
  .menu { position: fixed; min-width: min(232px, calc(100vw - 12px)); max-width: min(320px, calc(100vw - 12px)); max-height: calc(100vh - 12px); overflow-y: auto; box-sizing: border-box; padding: 6px; border-radius: var(--r-lg); background: color-mix(in srgb, var(--bg-sunken) 94%, transparent); backdrop-filter: blur(22px);
    border: 1px solid var(--line-hi); box-shadow: var(--shadow-menu); animation: popup var(--t) var(--ease) both; }
  @keyframes popup { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
  .section { height: 1px; background: var(--line); margin: 5px 8px; }
  .item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 12px; border: 0; border-radius: var(--r); background: none; color: var(--text); text-align: left; cursor: pointer; transition: background var(--t-tap) var(--ease); }
  .item:hover:not(:disabled), .item.open { background: var(--glass-hi); }
  .item:disabled { color: var(--dim-2); cursor: default; }
  .item:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ring-soft); }
  .t { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .item svg { flex: none; color: var(--dim); }
  .pod { width: min(250px, calc(100vw - 12px)); min-width: 0; max-width: none; } /* fixed width: the submenu position is computed by it and does not drift after the list is drawn */
  .heading { padding: 6px 12px 4px; color: var(--dim-2); font-size: var(--fs-10); letter-spacing: 0.14em; text-transform: uppercase; }
  .spisok { max-height: 288px; overflow-y: auto; overscroll-behavior: contain; position: relative; }
  .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--c); box-shadow: 0 0 8px -1px var(--c); }
  .hint { flex: none; color: var(--dim-2); font-size: var(--fs-10); }
  .empty { padding: 12px; text-align: center; color: var(--dim-2); font-size: var(--fs-12); }
  .search { width: calc(100% - 8px); height: 30px; margin: 2px 4px 6px; padding: 0 12px; box-sizing: border-box; border-radius: var(--pill); border: 1px solid var(--line); background: var(--glass); color: var(--text); font: inherit; font-size: var(--fs-12); outline: none; user-select: text; }
  .search:focus { border-color: var(--ring); box-shadow: 0 0 0 3px var(--ring-soft); }
</style>
