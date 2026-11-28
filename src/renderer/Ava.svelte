<script lang="ts">
  import type { Профиль } from '../shared/ipc'
  import { стильМетки } from '../shared/color'

  // Метка профиля: заливка по типу (сплошная / металлик / градиент / стекло), а кромка и свечение — ВСЕГДА цветом,
  // при любом типе и при картинке тоже (иначе метка пропадает). Цвет проходит проверку и поднимается до порога
  // видимости в shared/color.ts; в профиле хранится то, что ввёл человек. Буквы внутри нет.
  let { профиль, avatarsUrl, размер = 24 }: { профиль: Профиль; avatarsUrl: string; размер?: number } = $props()

  const ст = $derived(стильМетки(профиль.metka, профиль.id))
  // Имя файла из JSON не доверяем: только [\w-]+.png, чтобы нельзя было вывести путь за каталог картинок.
  const картинка = $derived(профиль.avatar && /^[\w-]+\.png$/.test(профиль.avatar) ? avatarsUrl + профиль.avatar : '')
</script>

<span class="ava" style="--kromka: {ст.kromka}; --zalivka: {ст.zalivka}; --s: {размер}px"><i></i>{#if картинка}<img src={картинка} alt="" />{/if}</span>

<style>
  .ava { position: relative; display: block; flex: none; width: var(--s); height: var(--s); box-sizing: border-box; border-radius: 50%; overflow: hidden; background: var(--glass);
    border: 1.5px solid var(--kromka); box-shadow: 0 0 14px -3px var(--kromka); }
  i { position: absolute; inset: 0; display: block; background: var(--zalivka); }
  img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
</style>