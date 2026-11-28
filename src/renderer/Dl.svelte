<script lang="ts">
  import type { ЗагрузкиAPI, Загрузка, СостояниеЗагрузок } from '../shared/ipc'
  import { ВЫСОТА_ШАПКИ } from '../shared/tokens'
  import { слово } from '../shared/i18n'

  const api = (window as unknown as { silasDl: ЗагрузкиAPI }).silasDl
  let s = $state<СостояниеЗагрузок>({ список: [], папка: '', очищать: false })
  // Тело в скобках, без возврата значения: `(x) => (s = x)` возвращало реактивную обёртку Svelte, мост contextBridge не может её
  // скопировать и на каждое состояние бросал «An object could not be cloned». Раньше это тихо сыпалось в лог, сторож слоя (main/sloy.ts)
  // справедливо считает такую страницу сломанной.
  api.наСостояние((x) => { s = x })

  const закрыть = () => api.действие({ тип: 'zakryt' })
  const размерТекстом = (б: number) => (б < 0 ? '—' : б < 1024 ? `${б} ${слово('dl.u.b')}` : б < 1048576 ? `${(б / 1024).toFixed(0)} ${слово('dl.u.kb')}` : б < 1073741824 ? `${(б / 1048576).toFixed(1)} ${слово('dl.u.mb')}` : `${(б / 1073741824).toFixed(2)} ${слово('dl.u.gb')}`)
  const скоростьТекстом = (б: number) => (б > 0 ? `${размерТекстом(б)}/${слово('dl.u.s')}` : '')
  function осталось(d: Загрузка): string {
    if (d.скорость <= 0 || d.размер <= 0) return ''
    const с = Math.max(0, Math.round((d.размер - d.получено) / d.скорость))
    return с < 60 ? слово('dl.left.s', { n: с }) : с < 3600 ? слово('dl.left.m', { n: Math.round(с / 60) }) : слово('dl.left.h', { n: (с / 3600).toFixed(1) })
  }
  const доля = (d: Загрузка) => (d.размер > 0 ? Math.min(100, Math.round((d.получено / d.размер) * 100)) : 0)
  const расширение = (имя: string) => (имя.includes('.') ? имя.split('.').pop()!.toLowerCase() : '')
  const идёт = (d: Загрузка) => d.состояние === 'idet' || d.состояние === 'pauza'
  function строкаСостояния(d: Загрузка): string {
    switch (d.состояние) {
      case 'idet': return [`${размерТекстом(d.получено)} ${слово('dl.of')} ${d.размер > 0 ? размерТекстом(d.размер) : '?'}`, скоростьТекстом(d.скорость), осталось(d)].filter(Boolean).join(' · ')
      case 'pauza': return `${слово('dl.paused')} · ${размерТекстом(d.получено)} ${слово('dl.of')} ${d.размер > 0 ? размерТекстом(d.размер) : '?'}`
      case 'podtverdit': return d.завершена ? слово('dl.waits') : `${слово('dl.quarantine')} · ${размерТекстом(d.получено)}`
      case 'gotovo': return `${слово('dl.done')} · ${размерТекстом(d.размер > 0 ? d.размер : d.получено)}`
      case 'otmenena': return слово('dl.cancelled')
      case 'prervana': return слово('dl.broken')
    }
  }
  const есть = $derived(s.список.some((d) => d.состояние === 'gotovo' || d.состояние === 'otmenena' || d.состояние === 'prervana'))
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && закрыть()} onblur={закрыть} />

<!-- Подложка на всю область окна: клик мимо закрывает панель (сам view тоже на всё окно и прозрачный) -->
<div class="podlozhka" role="presentation" onmousedown={закрыть}></div>

<div class="panel" style="top:{ВЫСОТА_ШАПКИ}px" role="dialog" aria-label={слово('dl.title')}>
  <div class="golova">
    <span class="zag">{слово('dl.title')}</span>
    {#if есть}<button class="ssylka" type="button" onclick={() => api.действие({ тип: 'ochistit', id: 0 })}>{слово('dl.clear')}</button>{/if}
  </div>
  <div class="spisok js-polosa">
    {#each s.список as d (d.id)}
      <div class="el" class:prog={d.программа && d.состояние === 'podtverdit'}>
        <div class="verh">
          <span class="nm" title={d.имя}>{d.имя}</span>
          {#if идёт(d)}
            {#if d.состояние === 'idet'}<button class="kn" type="button" title={слово('dl.pause')} aria-label={слово('dl.pause')} onclick={() => api.действие({ тип: 'pauza', id: d.id })}><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg></button>
            {:else}<button class="kn" type="button" title={слово('dl.resume')} aria-label={слово('dl.resume')} onclick={() => api.действие({ тип: 'prodolzhit', id: d.id })}><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5l12 7-12 7z"/></svg></button>{/if}
          {/if}
          {#if идёт(d) || d.состояние === 'podtverdit'}<button class="kn" type="button" title={слово('dl.cancel')} aria-label={слово('dl.cancelAria')} onclick={() => api.действие({ тип: 'otmena', id: d.id })}><svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>{/if}
        </div>
        {#if идёт(d) || (d.состояние === 'podtverdit' && !d.завершена)}
          <div class="polosa-prog"><i style="width:{доля(d)}%"></i></div>
        {/if}
        <div class="sost" class:err={d.состояние === 'prervana'}>{строкаСостояния(d)}</div>
        {#if d.программа && d.состояние === 'podtverdit'}
          <div class="pred">
            <b>{слово('dl.exe.title', { ext: расширение(d.имя) })}</b> {слово('dl.exe.body')}
            <div class="ryad">
              <button class="act" type="button" onclick={() => api.действие({ тип: 'podtverdit', id: d.id })}>{слово('dl.exe.save')}</button>
              <button class="act ghost" type="button" onclick={() => api.действие({ тип: 'otmena', id: d.id })}>{слово('dl.exe.discard')}</button>
            </div>
          </div>
        {:else if d.состояние === 'gotovo'}
          <div class="ryad"><button class="ssylka" type="button" onclick={() => api.действие({ тип: 'pokazat', id: d.id })}>{слово('dl.show')}</button></div>
        {:else if d.состояние === 'prervana'}
          <div class="ryad"><button class="ssylka" type="button" onclick={() => api.действие({ тип: 'zanovo', id: d.id })}>{слово('dl.again')}</button></div>
        {/if}
      </div>
    {/each}
    {#if !s.список.length}<div class="pusto">{слово('dl.empty')}</div>{/if}
  </div>
  <!-- «Очищать список при выходе» — поле профиля; потом ляжет к общему «чистить при выходе» -->
  <button class="galka" type="button" role="checkbox" aria-checked={s.очищать} onclick={() => api.действие({ тип: 'ochistkaPriVyhode', znachenie: !s.очищать })}>
    <span class="kv"><svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="m5 12 5 5 9-10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
    {слово('dl.clearOnExit')}
  </button>
  <div class="nizh" title={s.папка}>{слово('dl.folder')} {s.папка}</div>
</div>

<style>
  /* Слой прозрачный: view лежит поверх вкладки, любой фон залил бы сайт под ним. */
  :global(html), :global(body) { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  :global(body) { color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  .podlozhka { position: fixed; inset: 0; }
  .panel { position: fixed; right: 12px; width: 372px; max-height: calc(100vh - 100px); display: flex; flex-direction: column; padding: 8px; border-radius: var(--r-lg); background: color-mix(in srgb, var(--bg-sunken) 94%, transparent); backdrop-filter: blur(22px);
    border: 1px solid var(--line-hi); box-shadow: var(--shadow-menu); animation: vsplyt var(--t) var(--ease) both; box-sizing: border-box; }
  @keyframes vsplyt { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
  .golova { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px 8px; }
  .zag { font-weight: 600; font-size: var(--fs-14); }
  .spisok { overflow-y: auto; overscroll-behavior: contain; position: relative; display: flex; flex-direction: column; gap: 6px; min-height: 0; }
  .el { padding: 10px 12px; border-radius: var(--r); background: var(--glass); border: 1px solid var(--line); }
  .el.prog { border-color: var(--warn); }
  .verh { display: flex; align-items: center; gap: 4px; }
  .nm { flex: 1; min-width: 0; font-size: var(--fs-13); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kn { flex: none; display: grid; place-items: center; width: var(--hit); height: var(--hit); border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer; }
  .kn:hover { background: var(--glass-hi); color: var(--text); }
  .polosa-prog { height: 3px; margin: 8px 0 6px; border-radius: var(--r-xs); background: var(--line); overflow: hidden; }
  .polosa-prog i { display: block; height: 100%; background: var(--steel-hi); border-radius: var(--r-xs); transition: width var(--t) var(--ease); }
  .sost { margin-top: 4px; font-size: var(--fs-11); color: var(--dim); }
  .sost.err { color: var(--danger); }
  .pred { margin-top: 8px; padding: 9px 10px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--warn) 10%, transparent); font-size: var(--fs-12); line-height: 1.45; color: var(--text); user-select: text; }
  .ryad { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
  .act { height: 28px; padding: 0 12px; border: 1px solid var(--ring); border-radius: var(--pill); background: var(--ring-soft); color: var(--text); font-size: var(--fs-12); cursor: pointer; }
  .act:hover { background: var(--glass-hi); } .act.ghost { border-color: var(--line); background: transparent; color: var(--dim); }
  .ssylka { padding: 0; border: 0; background: none; color: var(--steel-hi); font-size: var(--fs-12); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
  .ssylka:hover { color: var(--text); }
  .pusto { padding: 22px 12px; text-align: center; color: var(--dim-2); font-size: var(--fs-12); }
  .galka { display: flex; align-items: center; gap: 9px; margin: 8px 8px 0; padding: 0; border: 0; background: none; color: var(--dim); font-size: var(--fs-12); cursor: pointer; text-align: left; }
  .galka:hover { color: var(--text); }
  .kv { flex: none; width: 16px; height: 16px; border-radius: var(--r-xs); border: 1px solid var(--line-hi); background: var(--glass); display: grid; place-items: center; color: transparent; transition: background var(--t) var(--ease), color var(--t) var(--ease); }
  .galka[aria-checked='true'] .kv { background: var(--steel-hi); border-color: transparent; color: var(--bg); }
  .nizh { padding: 8px 8px 2px; color: var(--dim-2); font-size: var(--fs-10); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
