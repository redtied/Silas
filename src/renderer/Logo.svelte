<script lang="ts">
  import { mark, loadMarkFont } from '../shared/mark'

  // The curl in the header: an S with grooves. Small size: light steel in one color (a chrome sheen at 22px
  // is unreadable, and a "quiet header" per design.md must not draw attention).
  let { size = 22 }: { size?: number } = $props()
  let canvas: HTMLCanvasElement

  $effect(() => {
    const px = Math.round(size * (window.devicePixelRatio || 1))
    canvas.width = canvas.height = px
    // The font must be loaded BEFORE drawing, otherwise canvas silently takes the system one.
    void loadMarkFont().then(() => {
      const g = canvas.getContext('2d')!
      g.clearRect(0, 0, px, px)
      // The color is FIXED. Before, it came from the theme's --text, and in "Terminal" the text is green, and the mark in the header became
      // green (the "green stuff" bug held even after fixing the start page). The mark is not recolored by a theme.
      g.drawImage(mark(px, 'C', '#d4d4dc'), 0, 0)
    })
  })
</script>

<canvas bind:this={canvas} style="width:{size}px;height:{size}px" aria-label="Silas"></canvas>

<style>
  canvas { display: block; }
</style>