// Page zoom steps, as in Chrome. We store percents as integers.
export const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500] as const

// direction: 1 is larger, -1 is smaller, 0 resets to 100. The current value between steps (for example 120) rounds to the nearest step in the needed direction.
export function nextZoom(currentOne: number, direction: 1 | -1 | 0): number {
  if (direction === 0) return 100
  if (direction === 1) return ZOOM_STEPS.find((sh) => sh > currentOne) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
  const less = [...ZOOM_STEPS].reverse().find((sh) => sh < currentOne)
  return less ?? ZOOM_STEPS[0]
}
export const allowedZoom = (n: unknown): n is number => typeof n === 'number' && (ZOOM_STEPS as readonly number[]).includes(n)
