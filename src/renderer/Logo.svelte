<script lang="ts">
  import { знак, загрузитьШрифтЗнака } from '../shared/znak'

  // Завиток в шапке: S с бороздками. Мелкий размер — светлая сталь одним цветом (хромовый перелив на 22px
  // не читается, а «тихая шапка» по design.md не должна привлекать внимание).
  let { размер = 22 }: { размер?: number } = $props()
  let холст: HTMLCanvasElement

  $effect(() => {
    const px = Math.round(размер * (window.devicePixelRatio || 1))
    холст.width = холст.height = px
    // Шрифт должен быть загружен ДО рисования, иначе canvas молча возьмёт системный.
    void загрузитьШрифтЗнака().then(() => {
      const g = холст.getContext('2d')!
      g.clearRect(0, 0, px, px)
      g.drawImage(знак(px, 'C', getComputedStyle(document.documentElement).getPropertyValue('--text').trim()), 0, 0)
    })
  })
</script>

<canvas bind:this={холст} style="width:{размер}px;height:{размер}px" aria-label="Silas"></canvas>

<style>
  canvas { display: block; }
</style>