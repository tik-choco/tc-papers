/** Commit related keys together, restoring originals if any write fails. */
export function writeStorage(values: [string, string | null][]): void {
  const originals = values.map(([key]) => [key, localStorage.getItem(key)] as const)
  const restore = ([key, value]: readonly [string, string | null]) => {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  }
  let attempted = 0
  try {
    for (const entry of values) { attempted++; restore(entry) }
  } catch (error) {
    const retry: (readonly [string, string | null])[] = []
    for (const entry of originals.slice(0, attempted).reverse()) {
      try { restore(entry) } catch { retry.push(entry) }
    }
    for (const entry of retry) { try { restore(entry) } catch { /* Keep the original failure. */ } }
    throw error
  }
}
