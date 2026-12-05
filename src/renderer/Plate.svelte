<script lang="ts">
  import { tick } from 'svelte'
  import type { PlateText } from '../shared/ipc'
  import { tr } from '../shared/i18n'

  const api = (window as unknown as { silasPlate: { onText(cb: (tt: PlateText & { maxVal?: number }) => void): void; size(w: number, h: number): void } }).silasPlate
  let tt = $state<PlateText | null>(null)
  let maxVal = $state(600)
  let el = $state<HTMLElement | null>(null)
  // The redraw key: for every new address the plate "slides in" again (opacity + translateY, --t)
  let key = $state(0)

  api.onText(async (x) => {
    tt = x; maxVal = x.maxVal ?? 600; key++
    await tick()
    // We report the size to main after drawing: the layer shrinks exactly to the text and does not intercept clicks around the plate
    if (el) { const r = el.getBoundingClientRect(); api.size(r.width, r.height) }
  })
</script>

{#key key}
  {#if tt}
    <div class="p" bind:this={el} style="max-width:{maxVal}px">
      {#if tt.raw}
        <span class="raw">{tt.raw}</span>
      {:else}
        {#if tt.scheme}<span class="sx">{tt.scheme}</span>{/if}
        {#if tt.loginName}<span class="log">{tr('plate.login')}</span>{/if}
        <span class="host">{tt.hostName}</span><span class="path">{tt.pathName === '/' ? '' : tt.pathName}</span>
      {/if}
    </div>
  {/if}
{/key}

<style>
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { font-family: var(--font); font-size: var(--fs-12); color: var(--text); user-select: none; cursor: default; }
  /* The domain whole and first (flex: none is not allowed: one that is too long wraps but is not cut), only the path is truncated */
  .p { display: inline-flex; align-items: baseline; box-sizing: border-box; padding: 6px 12px; border-radius: var(--r-sm) var(--r-sm) 0 0; background: var(--bg-sunken); border: var(--bw, 1px) solid var(--line-hi); border-bottom: 0; animation: signIn var(--t) var(--ease) both; }
  @keyframes signIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
  .host { flex: none; max-width: 100%; overflow-wrap: anywhere; font-weight: 600; color: var(--text); }
  .path { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dim); }
  .sx { flex: none; color: var(--dim); }
  .log { flex: none; margin-right: 6px; padding: 0 6px; border-radius: var(--pill); background: color-mix(in srgb, var(--warn) 18%, transparent); color: var(--warn); font-size: var(--fs-11); }
  .raw { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dim); }
</style>
