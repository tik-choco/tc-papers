import type { CriterionId, DecisionJudgement, Evidence, ReviewResult, ScanInfo } from '../types'

/**
 * Evaluation function.
 *
 * The model only supplies per-criterion 1–5 judgements with quoted evidence. The final
 * score is computed here, deterministically, so it can be audited and recomputed when
 * the function changes (raw judgements are what gets stored).
 *
 * 1. Evidence check: every quote is matched against the scanned text. A judgement's
 *    distance from neutral (3) is scaled by k = 0.5 + 0.5 × verifiedRatio, so ungrounded
 *    or hallucinated evidence pulls the criterion toward 3.
 * 2. Weighted mean of adjusted criteria, mapped to 0–100.
 * 3. Structure completeness (detected locally from the text) contributes 10%.
 * 4. Gates: unsound methodology caps at 40, any fatal flaw caps at 45.
 *
 * When a System One decision model judged the review (review.decision), its per-criterion
 * level probabilities replace the reviewer's 1–5 ratings and self-reported confidence, and
 * its yes/no probabilities decide the gates. Quotes still come from the reviewer.
 */
export const SCORER_VERSION = 2

/** A gate applies only when the decision model puts its probability above this. */
export const GATE_THRESHOLD = 0.6

export interface Criterion {
  id: CriterionId
  weight: number
  question: string
  /** Descriptions of levels 1, 3 and 5. */
  levels: [string, string, string]
  /** The question and its anchored levels as one line, as the reviewer sees it. */
  anchors: string
}

const criterion = (id: CriterionId, weight: number, question: string, levels: Criterion['levels']): Criterion =>
  ({ id, weight, question, levels, anchors: `${question} 1 = ${levels[0]}, 3 = ${levels[1]}, 5 = ${levels[2]}.` })

export const CRITERIA: Criterion[] = [
  criterion('soundness', 0.25, 'Are methods, derivations and claims technically correct and justified?', ['major errors or unsupported central claims', 'mostly correct with notable gaps', 'rigorous with no identifiable errors']),
  criterion('evidence', 0.2, 'Do experiments/data/proofs actually support the claims (baselines, ablations, statistics, sample size)?', ['no or anecdotal evidence', 'supports main claim with missing controls', 'strong, well-controlled, statistically sound']),
  criterion('novelty', 0.2, 'How new is the contribution relative to cited prior work?', ['known or incremental re-packaging', 'meaningful but expected extension', 'clearly new idea or result']),
  criterion('significance', 0.15, 'Impact if the claims hold.', ['negligible', 'useful to a sub-community', 'likely to change practice or open a direction']),
  criterion('clarity', 0.1, 'Organization, precision of writing, figures, definitions.', ['hard to follow', 'understandable with effort', 'clear and precise']),
  criterion('reproducibility', 0.1, 'Could an expert reproduce the work (details, hyperparameters, code/data availability)?', ['key details missing', 'partially', 'fully specified with artifacts']),
]

export const STRUCTURE_CHECKS: { id: string; pattern: RegExp }[] = [
  { id: 'abstract', pattern: /\babstract\b|要旨|概要|摘要/i },
  { id: 'method', pattern: /\bmethods?\b|\bmethodology\b|\bapproach\b|提案手法|手法|方法/i },
  { id: 'results', pattern: /\bexperiments?\b|\bevaluation\b|\bresults\b|実験|評価|結果/i },
  { id: 'limitations', pattern: /\blimitations?\b|threats to validity|\bfuture work\b|限界|課題|今後/i },
  { id: 'references', pattern: /\breferences\b|\bbibliography\b|参考文献|引用文献/i },
  { id: 'artifacts', pattern: /github\.com|gitlab\.|zenodo|huggingface\.co|osf\.io|code (?:is |will be )?(?:publicly )?available|ソースコード|公開して/i },
]

export type Decision = 'strong-accept' | 'accept' | 'borderline' | 'weak-reject' | 'reject'

/** Lower bound of each decision band, highest first. */
export const DECISION_BANDS: { decision: Decision; min: number }[] = [
  { decision: 'strong-accept', min: 80 }, { decision: 'accept', min: 65 }, { decision: 'borderline', min: 50 }, { decision: 'weak-reject', min: 35 }, { decision: 'reject', min: 0 },
]
export const BASE_SHARE = 0.9
export const CAP_UNSOUND = 40
export const CAP_FATAL = 45

export interface CriterionScore {
  id: CriterionId
  weight: number
  raw: number
  adjusted: number
  verified: number
  quotes: number
  /** Per-quote verification result, aligned with the model's evidence array. */
  checks: boolean[]
  /** Contribution to the 0–100 total before caps. */
  points: number
}

export type ScoringMethod = 'decision' | 'review'

export interface ScoreBreakdown {
  version: number
  /** Where the 1–5 ratings, confidence and gates came from. */
  method: ScoringMethod
  /** Decision model probabilities behind the gates, when it was used. */
  gates?: { unsound: number; fatal: number }
  total: number
  base: number
  decision: Decision
  criteria: CriterionScore[]
  structure: { id: string; present: boolean }[]
  completeness: number
  /** Contribution of the structure check to the total before caps. */
  structurePoints: number
  /** Total before caps, unrounded. */
  uncapped: number
  caps: ('unsound' | 'fatal')[]
  confidence: number
  confidenceFactors: { self: number; verifiedRatio: number; truncated: boolean; mostlyOcr: boolean }
}

export function normalizeForMatch(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\[page \d+\]/g, '').replace(/-\s*\n\s*/g, '').replace(/[\s\p{P}\p{S}]+/gu, '')
}

/** A quote counts as verified when ≥70% of its 12-character chunks appear in the source (tolerates OCR noise). */
export function verifyQuote(quote: string, normalizedSource: string): boolean {
  const q = normalizeForMatch(quote)
  if (q.length < 8) return false
  if (normalizedSource.includes(q)) return true
  const size = 12, chunks: string[] = []
  for (let i = 0; i + size <= q.length; i += size) chunks.push(q.slice(i, i + size))
  if (chunks.length < 2) return false
  return chunks.filter(chunk => normalizedSource.includes(chunk)).length / chunks.length >= 0.7
}

export function decide(total: number): Decision {
  return DECISION_BANDS.find(band => total >= band.min)?.decision ?? 'reject'
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Non-negative, finite probabilities scaled to sum to 1, or null when there is no mass to scale. */
export function normalizeProbabilities(probabilities: number[]): number[] | null {
  const clean = probabilities.map(p => Number.isFinite(p) && p > 0 ? p : 0)
  const sum = clean.reduce((a, b) => a + b, 0)
  return sum > 0 ? clean.map(p => p / sum) : null
}

/** Probability-weighted level on the 1–5 scale; probabilities are for levels 1..5, lowest first. */
export function levelFromProbabilities(probabilities: number[]): number {
  const p = normalizeProbabilities(probabilities)
  return p ? clamp(1 + p.reduce((sum, value, i) => sum + value * i, 0), 1, 5) : 3
}

/** How concentrated the distribution is: 1 for a single level, 0 for a uniform spread (1 − normalized entropy). */
export function peakedness(probabilities: number[]): number {
  const p = normalizeProbabilities(probabilities)
  if (!p || p.length < 2) return 0
  const entropy = -p.reduce((sum, value) => sum + (value > 0 ? value * Math.log(value) : 0), 0)
  return clamp(1 - entropy / Math.log(p.length), 0, 1)
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** A stored judgement is used only when every part the score needs is present; otherwise the ratings are. */
function usableJudgement(judgement: ReviewResult['decision']): DecisionJudgement | undefined {
  if (!judgement || !finite(judgement.unsound) || !finite(judgement.fatal) || !judgement.criteria) return undefined
  return CRITERIA.every(({ id }) => {
    const c = judgement.criteria[id]
    return c && finite(c.confidence) && Array.isArray(c.probabilities) && c.probabilities.every(finite) && normalizeProbabilities(c.probabilities)
  }) ? judgement : undefined
}

export function scoreReview(review: ReviewResult, sourceText: string, scan?: ScanInfo): ScoreBreakdown {
  const source = normalizeForMatch(sourceText)
  const judged = usableJudgement(review.decision)
  const criteria = CRITERIA.map(({ id, weight }) => {
    const rating = review.criteria[id]
    const raw = judged ? levelFromProbabilities(judged.criteria[id].probabilities) : clamp(rating?.score || 3, 1, 5)
    const evidence: Evidence[] = rating?.evidence || []
    const checks = evidence.map(item => verifyQuote(item.quote, source))
    const verified = checks.filter(Boolean).length
    const ratio = evidence.length ? verified / evidence.length : 0
    const adjusted = 3 + (raw - 3) * (0.5 + 0.5 * ratio)
    return { id, weight, raw, adjusted, verified, quotes: evidence.length, checks, points: BASE_SHARE * weight * (adjusted - 1) / 4 * 100 }
  })
  const base = criteria.reduce((sum, c) => sum + c.weight * (c.adjusted - 1) / 4 * 100, 0)
  const structure = STRUCTURE_CHECKS.map(({ id, pattern }) => ({ id, present: pattern.test(sourceText) }))
  const completeness = structure.filter(s => s.present).length / structure.length
  const structurePoints = (1 - BASE_SHARE) * completeness * 100
  const uncapped = BASE_SHARE * base + structurePoints
  let total = uncapped
  const caps: ScoreBreakdown['caps'] = []
  const unsound = judged ? judged.unsound > GATE_THRESHOLD : criteria.find(c => c.id === 'soundness')!.adjusted < 2
  const fatal = judged ? judged.fatal > GATE_THRESHOLD : review.fatalFlaws.length > 0
  if (unsound) { caps.push('unsound'); total = Math.min(total, CAP_UNSOUND) }
  if (fatal) { caps.push('fatal'); total = Math.min(total, CAP_FATAL) }
  total = Math.round(clamp(total, 0, 100))

  const quotes = criteria.reduce((sum, c) => sum + c.quotes, 0)
  const verifiedRatio = quotes ? criteria.reduce((sum, c) => sum + c.verified, 0) / quotes : 0
  // The decision model's certainty per criterion replaces the reviewer's self-reported 1–3 confidence.
  const selfConfidence = judged
    ? CRITERIA.reduce((sum, { id }) => sum + clamp(judged.criteria[id].confidence, 0, 1), 0) / CRITERIA.length
    : CRITERIA.reduce((sum, { id }) => sum + clamp(review.criteria[id]?.confidence || 1, 1, 3), 0) / CRITERIA.length / 3
  let confidence = selfConfidence * (0.5 + 0.5 * verifiedRatio)
  const truncated = Boolean(scan?.truncated)
  const mostlyOcr = Boolean(scan && scan.scannedPages && scan.ocrPages / scan.scannedPages > 0.5)
  if (truncated) confidence *= 0.85
  if (mostlyOcr) confidence *= 0.9

  return { version: SCORER_VERSION, method: judged ? 'decision' : 'review', ...(judged ? { gates: { unsound: judged.unsound, fatal: judged.fatal } } : {}),
    total, base: Math.round(base), decision: decide(total), criteria, structure, completeness, structurePoints, uncapped, caps,
    confidence: Math.round(confidence * 100) / 100, confidenceFactors: { self: selfConfidence, verifiedRatio, truncated, mostlyOcr } }
}
