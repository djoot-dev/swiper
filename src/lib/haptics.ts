export function hapticTick(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10)
    }
  } catch {
    // Ignore environments where vibrate is restricted or throws
  }
}

export function hapticConfirm(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(16)
    }
  } catch {
    // Ignore environments where vibrate is restricted or throws
  }
}

export function hapticSuccess(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([14, 40, 22])
    }
  } catch {
    // Ignore environments where vibrate is restricted or throws
  }
}
