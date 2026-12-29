import type { SwipeAction } from '../types'

function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
    }
  } catch {
    // Ignore environments where vibrate is restricted or throws
  }
}

export function hapticTick(): void {
  vibrate(8)
}

export function hapticArmed(): void {
  vibrate(14)
}

export function hapticConfirm(): void {
  vibrate(16)
}

export function hapticSwipe(action: SwipeAction): void {
  if (action === 'like') vibrate([12, 26, 16])
  else if (action === 'dislike') vibrate(24)
  else if (action === 'watchlist') vibrate([10, 22, 12])
  else vibrate(10)
}

export function hapticUndo(): void {
  vibrate([10, 20, 10])
}

export function hapticSuccess(): void {
  vibrate([14, 38, 22])
}
