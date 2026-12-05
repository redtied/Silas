<script lang="ts">
  import type { Profile } from '../shared/ipc'
  import { labelStyle } from '../shared/color'

  // The profile mark: fill by type (solid / metallic / gradient / glass), while the edge and glow are ALWAYS the color,
  // with any type and with a picture too (otherwise the mark vanishes). The color passes a check and is raised to the visibility
  // threshold in shared/color.ts; the profile stores what the user entered. There are no letters inside.
  let { profile, avatarsUrl, size = 24 }: { profile: Profile; avatarsUrl: string; size?: number } = $props()

  const markStyle = $derived(labelStyle(profile.mark, profile.id))
  // We do not trust a file name from JSON: only [\w-]+.png, so that the path cannot be led outside the pictures directory.
  const picture = $derived(profile.avatar && /^[\w-]+\.png$/.test(profile.avatar) ? avatarsUrl + profile.avatar : '')
</script>

<span class="avatar" style="--edge: {markStyle.edge}; --fill: {markStyle.fill}; --s: {size}px"><i></i>{#if picture}<img src={picture} alt="" />{/if}</span>

<style>
  .avatar { position: relative; display: block; flex: none; width: var(--s); height: var(--s); box-sizing: border-box; border-radius: 50%; overflow: hidden; background: var(--glass);
    border: 1.5px solid var(--edge); box-shadow: 0 0 14px -3px var(--edge); }
  i { position: absolute; inset: 0; display: block; background: var(--fill); }
  img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
</style>