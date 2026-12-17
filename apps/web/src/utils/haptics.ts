/**
 * Subtle tactile feedback on supported mobile devices without relying on audio.
 */
export function triggerHaptic(kind: 'tap' | 'success' | 'error' = 'tap'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    if (kind === 'tap') {
      navigator.vibrate(10);
    } else if (kind === 'success') {
      navigator.vibrate([12, 30, 16]);
    } else {
      navigator.vibrate([25, 45, 25]);
    }
  } catch {
    // Ignore blocked vibration calls
  }
}
