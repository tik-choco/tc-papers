import { MAX_PDF_SIZE } from '../pdf'
import { KINDS, type VaultState } from './state'
import { validClock } from './clock'
import { referencedTextParts } from './text-parts'

const fail = (): never => { throw new Error('Invalid vault state') }
const idPattern = /^[a-f0-9]{64}$/
const criteria = ['soundness', 'evidence', 'novelty', 'significance', 'clarity', 'reproducibility']
const storyKinds = ['background', 'problem', 'gap', 'claim', 'method', 'experiment', 'result', 'limitation', 'implication', 'concept']

function checkJson(value: unknown): void {
  let units = 0, count = 0
  const seen = new Set<object>()
  function visit(item: unknown, depth: number): void {
    if (++count > 500_000 || depth > 24) fail()
    if (typeof item === 'string') {
      if (item.length > 1_000_000) fail()
      if (/data:[^\s<>"'()\[\],]*,[^\s<>"'()\[\]]+/i.test(item)) fail()
      units += item.length
    } else if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail()
      units += 24
    } else if (typeof item === 'boolean' || item === null) units += 5
    else if (Array.isArray(item)) {
      if (item.length > 20_000 || seen.has(item)) fail()
      seen.add(item)
      for (const value of item) visit(value, depth + 1)
      seen.delete(item)
    } else if (item && typeof item === 'object') {
      if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) fail()
      if (seen.has(item)) fail()
      seen.add(item)
      const entries = Object.entries(item)
      if (entries.length > 20_000) fail()
      for (const [key, value] of entries) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype' || key.length > 500) fail()
        units += key.length
        visit(value, depth + 1)
      }
      seen.delete(item)
    } else fail()
    if (units > 16 * 1024 * 1024) fail()
  }
  visit(value, 0)
}

function object(value: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail()
  const result = value as Record<string, unknown>, allowed = new Set([...required, ...optional])
  if (required.some(key => !Object.hasOwn(result, key)) || Object.keys(result).some(key => !allowed.has(key))) fail()
  return result
}
function dictionary(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail()
  return value as Record<string, unknown>
}
function string(value: unknown, max = 200_000): void { if (typeof value !== 'string' || value.length > max) fail() }
function number(value: unknown, min: number, max: number, integer = false): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) fail()
}
function list(value: unknown, item: (value: unknown) => void, max = 10_000): void {
  if (!Array.isArray(value) || value.length > max) return fail()
  value.forEach(item)
}
function strings(value: unknown): void { list(value, item => string(item), 10_000) }
function page(value: unknown): void { if (value !== null) number(value, 1, 1_000_000, true) }
function timestamp(value: unknown): void { if (!validClock(value)) fail() }
function date(value: unknown): void {
  string(value, 100)
  timestamp(Date.parse(value as string))
}
function optional(obj: Record<string, unknown>, key: string, validate: (value: unknown) => void): void {
  if (Object.hasOwn(obj, key)) validate(obj[key])
}

function review(value: unknown): void {
  const r = object(value, ['createdAt', 'model', 'title', 'summary', 'strengths', 'weaknesses', 'questions', 'fatalFlaws', 'criteria'], ['overall', 'comments', 'pathToAcceptance', 'decision'])
  for (const key of ['createdAt', 'model', 'title', 'summary']) string(r[key])
  date(r.createdAt)
  for (const key of ['strengths', 'weaknesses', 'questions', 'fatalFlaws']) strings(r[key])
  optional(r, 'overall', string); optional(r, 'pathToAcceptance', strings)
  optional(r, 'comments', value => list(value, value => {
    const c = object(value, ['page', 'section', 'severity', 'comment', 'suggestion'])
    page(c.page); string(c.section); string(c.comment); string(c.suggestion)
    if (c.severity !== 'major' && c.severity !== 'minor') fail()
  }, 1000))
  const ratings = object(r.criteria, criteria)
  for (const key of criteria) {
    const c = object(ratings[key], ['score', 'confidence', 'rationale', 'evidence'])
    number(c.score, 1, 5); number(c.confidence, 1, 3); string(c.rationale)
    list(c.evidence, value => { const e = object(value, ['page', 'quote']); page(e.page); string(e.quote) }, 1000)
  }
  optional(r, 'decision', value => {
    const d = object(value, ['model', 'criteria', 'unsound', 'fatal'])
    string(d.model, 500); number(d.unsound, 0, 1); number(d.fatal, 0, 1)
    const judged = object(d.criteria, criteria)
    for (const key of criteria) {
      const c = object(judged[key], ['probabilities', 'confidence'])
      number(c.confidence, 0, 1)
      list(c.probabilities, value => number(value, 0, 1), 5)
      if ((c.probabilities as unknown[]).length !== 5) fail()
    }
  })
}

function reviewData(value: unknown): void {
  const r = object(value, [], ['review', 'history', 'score'])
  if (!Object.keys(r).length) fail()
  optional(r, 'review', review)
  optional(r, 'history', value => list(value, review, 1000))
  optional(r, 'score', value => {
    const s = object(value, ['total', 'decision', 'version'])
    number(s.total, 0, 100); string(s.decision, 100); number(s.version, 0, Number.MAX_SAFE_INTEGER, true)
  })
}

function study(value: unknown): void {
  const s = object(value, ['createdAt', 'model', 'thesis', 'nodes', 'edges', 'tree', 'questions', 'followUps'], ['lang'])
  for (const key of ['createdAt', 'model', 'thesis']) string(s[key])
  date(s.createdAt)
  optional(s, 'lang', value => string(value, 100))
  if (!Array.isArray(s.nodes) || !s.nodes.length) fail()
  list(s.nodes, value => {
    const n = object(value, ['id', 'kind', 'label', 'summary', 'pages'])
    string(n.id, 500); string(n.label); string(n.summary)
    if (typeof n.kind !== 'string' || !storyKinds.includes(n.kind)) fail()
    list(n.pages, value => number(value, 1, 1_000_000, true), 1000)
  }, 1000)
  list(s.edges, value => {
    const e = object(value, ['from', 'to', 'label'])
    string(e.from, 500); string(e.to, 500); string(e.label)
  }, 5000)
  const tree = dictionary(s.tree)
  const points = (value: unknown, depth: number): void => {
    if (depth > 12) fail()
    list(value, value => {
      const p = object(value, ['id', 'text', 'page', 'children'], ['q'])
      string(p.id, 500); string(p.text); page(p.page); optional(p, 'q', value => string(value, 500))
      points(p.children, depth + 1)
    }, 10_000)
  }
  for (const value of Object.values(tree)) points(value, 1)
  list(s.questions, value => {
    const q = object(value, ['id', 'text', 'nodeId', 'askedAt', 'model'], ['selection'])
    for (const key of ['id', 'text', 'nodeId', 'askedAt', 'model']) string(q[key])
    date(q.askedAt)
    optional(q, 'selection', string)
  })
  strings(s.followUps)
}

function paper(value: unknown, id: string): void {
  const p = object(value, ['id', 'name', 'size', 'title', 'addedAt'])
  if (p.id !== id) fail()
  string(p.name, 500); string(p.title, 500); string(p.addedAt, 100)
  date(p.addedAt)
  number(p.size, 1, MAX_PDF_SIZE, true)
}

export function parseVaultState(value: unknown): VaultState {
  checkJson(value)
  const root = object(value, ['v', 'papers', 'reviews', 'studies', 'tombstones'], ['textParts'])
  if (root.v !== 1) fail()
  const papers = dictionary(root.papers)
  for (const kind of KINDS) {
    const records = dictionary(root[kind])
    if (Object.keys(records).length > 10_000) fail()
    for (const [id, raw] of Object.entries(records)) {
      if (!idPattern.test(id)) fail()
      const record = object(raw, ['updatedAt', 'value'])
      timestamp(record.updatedAt)
      if (kind === 'papers') paper(record.value, id)
      else {
        if (!Object.hasOwn(papers, id)) fail()
        if (kind === 'reviews') reviewData(record.value)
        else study(record.value)
      }
    }
  }
  if (root.textParts !== undefined) {
    const parts = dictionary(root.textParts)
    for (const [id, size] of Object.entries(parts)) {
      if (!/^f:[a-f0-9]{64}$/.test(id)) fail()
      number(size, 1, MAX_PDF_SIZE, true)
    }
    if (Object.keys(parts).length !== Object.keys(referencedTextParts(value as VaultState)).length) fail()
  } else referencedTextParts(value as VaultState)
  const tombstones = object(root.tombstones, KINDS)
  for (const kind of KINDS) {
    const entries = dictionary(tombstones[kind])
    if (Object.keys(entries).length > 10_000) fail()
    for (const [id, at] of Object.entries(entries)) { if (!idPattern.test(id)) fail(); timestamp(at) }
  }
  const serialized = JSON.stringify(value)
  if (serialized.length > 16 * 1024 * 1024 || new TextEncoder().encode(serialized).byteLength > 16 * 1024 * 1024) fail()
  return JSON.parse(serialized) as VaultState
}
