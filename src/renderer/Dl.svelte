<script lang="ts">
  import type { DownloadsApi, Download, DownloadsState, DownloadAction } from '../shared/ipc'
  import { HEADER_HEIGHT } from '../shared/tokens'
  import { tr } from '../shared/i18n'

  const api = (window as unknown as { silasDl: DownloadsApi }).silasDl
  let s = $state<DownloadsState>({ profileId:0, generation:0, list: [], folder: '', cleaning: false })
  // A body in parentheses, with no returned value: `(x) => (s = x)` returned a Svelte reactive wrapper, which the contextBridge cannot
  // copy and threw "An object could not be cloned" on every state. Before this quietly spilled into the log, but the layer watchdog (main/layer.ts)
  // rightly considers such a page broken.
  api.onState((x) => { s = x })

  const act = (a: DownloadAction) => api.action(a,{profileId:s.profileId,generation:s.generation})
  const close = () => act({ type: 'close' })
  const sizeAsText = (bb: number) => (bb < 0 ? '—' : bb < 1024 ? `${bb} ${tr('dl.u.b')}` : bb < 1048576 ? `${(bb / 1024).toFixed(0)} ${tr('dl.u.kb')}` : bb < 1073741824 ? `${(bb / 1048576).toFixed(1)} ${tr('dl.u.mb')}` : `${(bb / 1073741824).toFixed(2)} ${tr('dl.u.gb')}`)
  const speedAsText = (bb: number) => (bb > 0 ? `${sizeAsText(bb)}/${tr('dl.u.s')}` : '')
  function remaining(d: Download): string {
    if (d.speed <= 0 || d.size <= 0) return ''
    const ss = Math.max(0, Math.round((d.size - d.received) / d.speed))
    return ss < 60 ? tr('dl.left.s', { n: ss }) : ss < 3600 ? tr('dl.left.m', { n: Math.round(ss / 60) }) : tr('dl.left.h', { n: (ss / 3600).toFixed(1) })
  }
  const share = (d: Download) => (d.size > 0 ? Math.min(100, Math.round((d.received / d.size) * 100)) : 0)
  const extension = (nameText: string) => (nameText.includes('.') ? nameText.split('.').pop()!.toLowerCase() : '')
  const running = (d: Download) => d.state === 'running' || d.state === 'paused'
  function statusRow(d: Download): string {
    switch (d.state) {
      case 'running': return [`${sizeAsText(d.received)} ${tr('dl.of')} ${d.size > 0 ? sizeAsText(d.size) : '?'}`, speedAsText(d.speed), remaining(d)].filter(Boolean).join(' · ')
      case 'paused': return `${tr('dl.paused')} · ${sizeAsText(d.received)} ${tr('dl.of')} ${d.size > 0 ? sizeAsText(d.size) : '?'}`
      case 'confirm': return d.finished ? tr('dl.waits') : `${tr('dl.quarantine')} · ${sizeAsText(d.received)}`
      case 'done': return `${tr('dl.done')} · ${sizeAsText(d.size > 0 ? d.size : d.received)}`
      case 'cancelled': return tr('dl.cancelled')
      case 'interrupted': return tr('dl.broken')
    }
  }
  const has = $derived(s.list.some((d) => d.state === 'done' || d.state === 'cancelled' || d.state === 'interrupted'))
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && close()} onblur={close} />

<!-- A backdrop over the whole window area: a click outside closes the panel (the view itself is also whole-window and transparent) -->
<div class="backdrop" role="presentation" onmousedown={close}></div>

<div class="panel" style="top:{HEADER_HEIGHT}px" role="dialog" aria-label={tr('dl.title')}>
  <div class="head">
    <span class="heading">{tr('dl.title')}</span>
    {#if has}<button class="link" type="button" onclick={() => act({ type: 'clear', id: 0 })}>{tr('dl.clear')}</button>{/if}
  </div>
  <div class="spisok js-strip">
    {#each s.list as d (d.id)}
      <div class="el" class:prog={d.program && d.state === 'confirm'}>
        <div class="top">
          <span class="nm" title={d.nameText}>{d.nameText}</span>
          {#if running(d)}
            {#if d.state === 'running'}<button class="kn" type="button" title={tr('dl.pause')} aria-label={tr('dl.pause')} onclick={() => act({ type: 'paused', id: d.id })}><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg></button>
            {:else}<button class="kn" type="button" title={tr('dl.resume')} aria-label={tr('dl.resume')} onclick={() => act({ type: 'resume', id: d.id })}><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5l12 7-12 7z"/></svg></button>{/if}
          {/if}
          {#if running(d) || d.state === 'confirm'}<button class="kn" type="button" title={tr('dl.cancel')} aria-label={tr('dl.cancelAria')} onclick={() => act({ type: 'cancel', id: d.id })}><svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>{/if}
        </div>
        {#if running(d) || (d.state === 'confirm' && !d.finished)}
          <div class="strip-prog"><i style="width:{share(d)}%"></i></div>
        {/if}
        <div class="state" class:err={d.state === 'interrupted'}>{statusRow(d)}</div>
        {#if d.program && d.state === 'confirm'}
          <div class="prev">
            <b>{tr('dl.exe.title', { ext: extension(d.nameText) })}</b> {tr('dl.exe.body')}
            <div class="row">
              <button class="act" type="button" onclick={() => act({ type: 'confirm', id: d.id })}>{tr('dl.exe.save')}</button>
              <button class="act ghost" type="button" onclick={() => act({ type: 'cancel', id: d.id })}>{tr('dl.exe.discard')}</button>
            </div>
          </div>
        {:else if d.state === 'done'}
          <div class="row"><button class="link" type="button" onclick={() => act({ type: 'open', id: d.id })}>{tr('dl.open')}</button><button class="link" type="button" onclick={() => act({ type: 'show', id: d.id })}>{tr('dl.show')}</button></div>
        {:else if d.state === 'interrupted' && d.url}
          <div class="row"><button class="link" type="button" onclick={() => act({ type: 'again', id: d.id })}>{tr('dl.again')}</button></div>
        {/if}
      </div>
    {/each}
    {#if !s.list.length}<div class="empty">{tr('dl.empty')}</div>{/if}
  </div>
  <!-- "Clear the list on exit" is a profile field; later it will tie into the shared "clear on exit" -->
  <button class="check" type="button" role="checkbox" aria-checked={s.cleaning} onclick={() => act({ type: 'cleanupOnExit', value: !s.cleaning })}>
    <span class="kv"><svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="m5 12 5 5 9-10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
    {tr('dl.clearOnExit')}
  </button>
  <div class="lower" title={s.folder}>{tr('dl.folder')} {s.folder}</div>
</div>

<style>
  /* The layer is transparent: the view lies over the tab, any background would fill the site under it. */
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  .backdrop { position: fixed; inset: 0; }
  .panel { position: fixed; right: 12px; width: 372px; max-height: calc(100vh - 100px); display: flex; flex-direction: column; padding: 8px; border-radius: var(--r-lg); background: color-mix(in srgb, var(--bg-sunken) 94%, transparent); backdrop-filter: blur(22px);
    border: 1px solid var(--line-hi); box-shadow: var(--shadow-menu); animation: popup var(--t) var(--ease) both; box-sizing: border-box; }
  @keyframes popup { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
  .head { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px 8px; }
  .heading { font-weight: 600; font-size: var(--fs-14); }
  .spisok { overflow-y: auto; overscroll-behavior: contain; position: relative; display: flex; flex-direction: column; gap: 6px; min-height: 0; }
  .el { padding: 10px 12px; border-radius: var(--r); background: var(--glass); border: 1px solid var(--line); }
  .el.prog { border-color: var(--warn); }
  .top { display: flex; align-items: center; gap: 4px; }
  .nm { flex: 1; min-width: 0; font-size: var(--fs-13); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kn { flex: none; display: grid; place-items: center; width: var(--hit); height: var(--hit); border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer; }
  .kn:hover { background: var(--glass-hi); color: var(--text); }
  .strip-prog { height: 3px; margin: 8px 0 6px; border-radius: var(--r-xs); background: var(--line); overflow: hidden; }
  .strip-prog i { display: block; height: 100%; background: var(--steel-hi); border-radius: var(--r-xs); transition: width var(--t) var(--ease); }
  .state { margin-top: 4px; font-size: var(--fs-11); color: var(--dim); }
  .state.err { color: var(--danger); }
  .prev { margin-top: 8px; padding: 9px 10px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--warn) 10%, transparent); font-size: var(--fs-12); line-height: 1.45; color: var(--text); user-select: text; }
  .row { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
  .act { height: 28px; padding: 0 12px; border: 1px solid var(--ring); border-radius: var(--pill); background: var(--ring-soft); color: var(--text); font-size: var(--fs-12); cursor: pointer; }
  .act:hover { background: var(--glass-hi); } .act.ghost { border-color: var(--line); background: transparent; color: var(--dim); }
  .link { padding: 0; border: 0; background: none; color: var(--steel-hi); font-size: var(--fs-12); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
  .link:hover { color: var(--text); }
  .empty { padding: 22px 12px; text-align: center; color: var(--dim-2); font-size: var(--fs-12); }
  .check { display: flex; align-items: center; gap: 9px; margin: 8px 8px 0; padding: 0; border: 0; background: none; color: var(--dim); font-size: var(--fs-12); cursor: pointer; text-align: left; }
  .check:hover { color: var(--text); }
  .kv { flex: none; width: 16px; height: 16px; border-radius: var(--r-xs); border: 1px solid var(--line-hi); background: var(--glass); display: grid; place-items: center; color: transparent; transition: background var(--t) var(--ease), color var(--t) var(--ease); }
  .check[aria-checked='true'] .kv { background: var(--steel-hi); border-color: transparent; color: var(--bg); }
  .lower { padding: 8px 8px 2px; color: var(--dim-2); font-size: var(--fs-10); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
