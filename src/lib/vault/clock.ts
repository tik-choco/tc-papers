export const MAX_FUTURE_MS = 366 * 24 * 60 * 60 * 1000

export function validClock(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= Date.now() + MAX_FUTURE_MS
}
