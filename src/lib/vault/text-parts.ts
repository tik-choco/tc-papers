import { getVaultPart, MAX_PDF_SIZE, storeVaultPart } from '../pdf'
import { KINDS, type VaultState } from './state'

const dataUrl = /data:[^\s<>"'()\[\],]*,[^\s<>"'()\[\]]+/gi
const token = /\[\[tc-papers:part:(f:[a-f0-9]{64})\]\]/g

export async function hashBytes(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function strings(value: unknown, visit: (value: string) => string): unknown {
  if (typeof value === 'string') return visit(value)
  if (Array.isArray(value)) return value.map(item => strings(item, visit))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, strings(item, visit)]))
  return value
}

export function referencedTextParts(state: VaultState): Record<string, number> {
  const result: Record<string, number> = {}
  for (const kind of KINDS) strings(state[kind], value => {
    for (const match of value.matchAll(token)) {
      const id = match[1]!
      const size = state.textParts?.[id]
      if (!Number.isSafeInteger(size) || size! <= 0 || size! > MAX_PDF_SIZE) throw new Error('Invalid text part reference')
      result[id] = size!
    }
    return value
  })
  return result
}

export function withTextParts(state: VaultState, sizes: Record<string, number> = state.textParts ?? {}): VaultState {
  const result: VaultState = { ...state, textParts: sizes }
  const referenced = referencedTextParts(result)
  if (Object.keys(referenced).length) result.textParts = referenced
  else delete result.textParts
  return result
}

export function extractTextParts(state: VaultState): VaultState | Promise<VaultState> {
  const urls = new Set<string>()
  for (const kind of KINDS) strings(state[kind], value => {
    for (const match of value.matchAll(dataUrl)) urls.add(match[0])
    return value
  })
  if (!urls.size) return withTextParts(state)
  return (async () => {
    const replacements = new Map<string, string>(), sizes = { ...state.textParts }
    for (const url of urls) {
      const bytes = new TextEncoder().encode(url)
      if (bytes.length > MAX_PDF_SIZE) throw new Error('Text attachment is too large')
      const id = `f:${await hashBytes(bytes)}`
      await storeVaultPart(id, bytes)
      replacements.set(url, `[[tc-papers:part:${id}]]`)
      sizes[id] = bytes.length
    }
    const result = { ...state }
    for (const kind of KINDS) Object.assign(result, { [kind]: strings(state[kind], value => value.replace(dataUrl, url => replacements.get(url)!)) })
    return withTextParts(result, sizes)
  })()
}

export function isTextPart(bytes: Uint8Array): boolean {
  return /^data:[^\s<>"'()\[\],]*,[^\s<>"'()\[\]]+$/i.test(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

export async function readTextPart(id: string): Promise<Uint8Array | null> {
  const part = await getVaultPart(id)
  if (!part || !part.bytes.length || part.bytes.length > MAX_PDF_SIZE) return null
  const bytes = new Uint8Array(part.bytes)
  return `f:${await hashBytes(bytes)}` === id && isTextPart(bytes) ? bytes : null
}

export async function hydrateTextParts(state: VaultState): Promise<{ state: VaultState; missing: Set<string> }> {
  const replacements = new Map<string, string>()
  for (const [id, size] of Object.entries(referencedTextParts(state))) {
    const bytes = await readTextPart(id)
    if (bytes && bytes.length !== size) throw new Error('Invalid text part size')
    if (bytes?.length === size) replacements.set(id, new TextDecoder().decode(bytes))
  }
  const result = { ...state }, missing = new Set<string>()
  for (const kind of KINDS) {
    const records = Object.fromEntries(Object.entries(state[kind]).map(([id, record]) => {
      let unresolved = false
      const hydrated = strings(record, value => value.replace(token, (match, part: string) => {
        if (replacements.has(part)) return replacements.get(part)!
        unresolved = true
        return match
      }))
      if (unresolved) missing.add(`${kind}:${id}`)
      return [id, hydrated]
    }))
    Object.assign(result, { [kind]: records })
  }
  return { state: result, missing }
}
