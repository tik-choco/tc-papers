import type { Paper, ReviewResult, Study } from '../../types'

export type PaperData = Pick<Paper, 'id' | 'name' | 'size' | 'title' | 'addedAt'>
export type ReviewData = { review?: ReviewResult; history?: ReviewResult[]; score?: Paper['score'] }
export interface VaultRecord<T> { updatedAt: number; value: T }
export type RecordKind = 'papers' | 'reviews' | 'studies'
export type Tombstones = Record<RecordKind, Record<string, number>>

export interface VaultState {
  v: 1
  papers: Record<string, VaultRecord<PaperData>>
  reviews: Record<string, VaultRecord<ReviewData>>
  studies: Record<string, VaultRecord<Study>>
  tombstones: Tombstones
  textParts?: Record<string, number>
}

export const KINDS: RecordKind[] = ['papers', 'reviews', 'studies']
export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000
export const emptyTombstones = (): Tombstones => ({ papers: {}, reviews: {}, studies: {} })
export const emptyState = (): VaultState => ({ v: 1, papers: {}, reviews: {}, studies: {}, tombstones: emptyTombstones() })

// Only fields used by the paper and study views are copied into a checkpoint.
function reviewValue(review: ReviewResult): ReviewResult {
  const criterionIds = ['soundness', 'evidence', 'novelty', 'significance', 'clarity', 'reproducibility'] as const
  return {
    createdAt: review.createdAt, model: review.model, title: review.title, summary: review.summary,
    strengths: review.strengths, weaknesses: review.weaknesses, questions: review.questions, fatalFlaws: review.fatalFlaws,
    ...(review.overall !== undefined ? { overall: review.overall } : {}),
    ...(review.comments !== undefined ? { comments: review.comments.map(c => ({ page: c.page, section: c.section, severity: c.severity, comment: c.comment, suggestion: c.suggestion })) } : {}),
    ...(review.pathToAcceptance !== undefined ? { pathToAcceptance: review.pathToAcceptance } : {}),
    criteria: Object.fromEntries(criterionIds.map(id => { const c = review.criteria[id]; return [id, {
      score: c.score, confidence: c.confidence, rationale: c.rationale,
      evidence: c.evidence.map(e => ({ page: e.page, quote: e.quote })),
    }] })) as ReviewResult['criteria'],
    ...(review.decision !== undefined ? { decision: {
      model: review.decision.model, unsound: review.decision.unsound, fatal: review.decision.fatal,
      criteria: Object.fromEntries(criterionIds.map(id => { const c = review.decision!.criteria[id]; return [id, {
        probabilities: [...c.probabilities], confidence: c.confidence,
      }] })) as NonNullable<ReviewResult['decision']>['criteria'],
    } } : {}),
  }
}

function studyValue(study: Study): Study {
  const points = (items: Study['tree'][string]): Study['tree'][string] => items.map(p => ({
    id: p.id, text: p.text, page: p.page, children: points(p.children), ...(p.q !== undefined ? { q: p.q } : {}),
  }))
  return {
    createdAt: study.createdAt, model: study.model, thesis: study.thesis,
    nodes: study.nodes.map(n => ({ id: n.id, kind: n.kind, label: n.label, summary: n.summary, pages: n.pages })),
    edges: study.edges.map(e => ({ from: e.from, to: e.to, label: e.label })),
    tree: Object.fromEntries(Object.entries(study.tree).map(([id, items]) => [id, points(items)])),
    questions: study.questions.map(q => ({ id: q.id, text: q.text, nodeId: q.nodeId, askedAt: q.askedAt, model: q.model, ...(q.selection !== undefined ? { selection: q.selection } : {}) })),
    followUps: study.followUps, ...(study.lang !== undefined ? { lang: study.lang } : {}),
  }
}

export function projectPaper(paper: Paper): { papers: PaperData; reviews?: ReviewData; studies?: Study } {
  const reviews: ReviewData = {
    ...(paper.review !== undefined ? { review: reviewValue(paper.review) } : {}),
    ...(paper.history !== undefined ? { history: paper.history.map(reviewValue) } : {}),
    ...(paper.score !== undefined ? { score: { total: paper.score.total, decision: paper.score.decision, version: paper.score.version } } : {}),
  }
  return {
    papers: { id: paper.id, name: paper.name, size: paper.size, title: paper.title, addedAt: paper.addedAt },
    ...(Object.keys(reviews).length ? { reviews } : {}),
    ...(paper.study ? { studies: studyValue(paper.study) } : {}),
  }
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>
    return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${stableStringify(object[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function fingerprint(value: unknown): string {
  const input = stableStringify(value)
  let a = 2166136261, b = 0x9e3779b9
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    a = Math.imul(a ^ c, 16777619)
    b = Math.imul(b ^ c, 2246822519)
  }
  return `${input.length}:${a >>> 0}:${b >>> 0}`
}
