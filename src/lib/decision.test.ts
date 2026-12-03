import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MistaiError, type DecisionRequest, type DecisionResponse, type ScoreQuestion } from '@tik-choco/mistai'
import { emptyLlmConfig, saveLlmConfig } from '@tik-choco/mistai/llm-config'
import type { CriterionId, Paper, ReviewResult } from '../types'
import { AI_PREFERENCES_KEY } from './aiPreferences'
import { CRITERIA, GATE_THRESHOLD, SCORER_VERSION, levelFromProbabilities, peakedness, scoreReview } from './score'
import { DECISION_TEXT_CHARS, judgementFromResponse, testDecisionModel, withDecision } from './decision'
import { projectPaper } from './vault/state'
import { parseVaultState } from './vault/validate'

const mocks = vi.hoisted(() => ({ requestDecision: vi.fn(), roomRequest: vi.fn() }))
vi.mock('@tik-choco/mistai', async importOriginal => ({
  ...await importOriginal<typeof import('@tik-choco/mistai')>(),
  requestDecision: mocks.requestDecision,
}))
vi.mock('./mist', () => ({ rooms: { requestRoomOpenAi: mocks.roomRequest } }))

const SOURCE = `[Page 1]
Abstract
We propose a sparse attention method that reduces memory by 43% on long documents.
[Page 2]
Method
Our approach replaces dense attention with locality-sensitive hashing buckets.
[Page 3]
Experiments
Results on three benchmarks show consistent gains over the baseline transformer.
Limitations: we only test English corpora.
Code is available at github.com/example/sparse.
References
[1] Vaswani et al.`
const REAL = 'reduces memory by 43% on long documents'

function review(score = 3, extra: Partial<ReviewResult> = {}): ReviewResult {
  const criteria = Object.fromEntries(CRITERIA.map(c => [c.id, { score, confidence: 1, rationale: '', evidence: [{ quote: REAL, page: 1 }] }])) as ReviewResult['criteria']
  return { createdAt: '2026-01-01T00:00:00.000Z', model: 'reviewer', title: 'T', summary: 'A sparse attention method.', strengths: [], weaknesses: [], questions: [], fatalFlaws: [], criteria, ...extra }
}

/** A decision response putting all mass of every criterion on `level` (1–5), with the given gate probabilities. */
function response(level: number, gates = { unsound: 0.1, fatal: 0.1 }, confidence?: number): DecisionResponse {
  const probabilities = Object.fromEntries([0, 1, 2, 3, 4].map(i => [String(i), i === level - 1 ? 1 : 0]))
  return {
    model: 'nimble',
    answers: {
      ...Object.fromEntries(CRITERIA.map(c => [c.id, { type: 'score', score: level - 1, legend: {}, probabilities, ...(confidence === undefined ? {} : { confidence }) }])),
      unsound: { type: 'noul', noul: gates.unsound },
      fatal: { type: 'noul', noul: gates.fatal },
    },
  } as unknown as DecisionResponse
}

function configure({ pickDecision = true, baseUrl = 'http://localhost:6478/v1' } = {}) {
  const config = emptyLlmConfig()
  config.providers = [{ id: 'decision', label: 'Decision', baseUrl, apiKey: 'test-key' }]
  config.defaultModel = { providerId: 'decision', model: 'nimble' }
  saveLlmConfig(config)
  localStorage.setItem(AI_PREFERENCES_KEY, JSON.stringify({
    v: 2, tasks: pickDecision ? { decision: { ref: { providerId: 'decision', model: 'nimble' } } } : {},
  }))
}

beforeEach(() => {
  localStorage.clear()
  mocks.requestDecision.mockReset()
  mocks.roomRequest.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('probabilities to ratings', () => {
  it('maps the probability-weighted level onto 1–5', () => {
    expect(levelFromProbabilities([1, 0, 0, 0, 0])).toBe(1)
    expect(levelFromProbabilities([0, 0, 0, 0, 1])).toBe(5)
    expect(levelFromProbabilities([0.5, 0, 0, 0, 0.5])).toBe(3)
    expect(levelFromProbabilities([0, 0, 0, 2, 2])).toBeCloseTo(4.5)
    expect(levelFromProbabilities([0, 0, 0, 0, 0])).toBe(3)
  })

  it('derives confidence from how concentrated the probabilities are', () => {
    expect(peakedness([0, 0, 1, 0, 0])).toBe(1)
    expect(peakedness([1, 1, 1, 1, 1])).toBeCloseTo(0)
    const spread = peakedness([0.1, 0.2, 0.4, 0.2, 0.1])
    expect(spread).toBeGreaterThan(0)
    expect(spread).toBeLessThan(peakedness([0, 0.1, 0.8, 0.1, 0]))
  })

  it("prefers the answer's confidence and falls back to the shape of the probabilities", () => {
    expect(judgementFromResponse(response(4, undefined, 0.42)).criteria.novelty.confidence).toBe(0.42)
    expect(judgementFromResponse(response(4)).criteria.novelty.confidence).toBe(1)
  })

  it('uses the decision ratings and certainty instead of the reviewer’s', () => {
    const judged = { ...review(2), decision: judgementFromResponse(response(5, undefined, 0.5)) }
    const s = scoreReview(judged, SOURCE)
    expect(s.method).toBe('decision')
    expect(s.criteria.every(c => c.raw === 5 && c.adjusted === 5)).toBe(true)
    expect(s.confidenceFactors.self).toBe(0.5)
    expect(s.confidence).toBe(0.5)
    expect(s.total).toBe(100)
  })
})

describe('gates', () => {
  it('pins the gate threshold', () => {
    expect(GATE_THRESHOLD).toBe(0.6)
  })

  it('caps only when the probability is above the threshold', () => {
    const at = (gates: { unsound: number; fatal: number }) => scoreReview({ ...review(), decision: judgementFromResponse(response(5, gates)) }, SOURCE)
    expect(at({ unsound: 0.6, fatal: 0.6 }).caps).toEqual([])
    expect(at({ unsound: 0.61, fatal: 0.1 })).toMatchObject({ caps: ['unsound'], total: 40, gates: { unsound: 0.61 } })
    expect(at({ unsound: 0.1, fatal: 0.61 })).toMatchObject({ caps: ['fatal'], total: 45 })
  })

  it('lets the decision model overrule fatal flaws listed by the reviewer', () => {
    const r = { ...review(5, { fatalFlaws: ['Evaluated on training data'] }), decision: judgementFromResponse(response(5)) }
    expect(scoreReview(r, SOURCE).caps).toEqual([])
    expect(scoreReview({ ...r, decision: undefined }, SOURCE).caps).toEqual(['fatal'])
  })
})

describe('asking the decision model', () => {
  it('sends one score question per criterion and the two gate questions', async () => {
    configure()
    mocks.requestDecision.mockResolvedValue(response(4))
    const long = SOURCE + 'x'.repeat(DECISION_TEXT_CHARS)
    const result = await withDecision(long, review())
    expect(result.decision?.model).toBe('nimble')

    const [target, request] = mocks.requestDecision.mock.calls[0] as [{ baseUrl: string; model: string }, DecisionRequest]
    expect(target).toMatchObject({ baseUrl: 'http://localhost:6478/v1', model: 'nimble' })
    expect(Object.keys(request.questions).sort()).toEqual([...CRITERIA.map(c => c.id), 'fatal', 'unsound'].sort())
    for (const { id, levels } of CRITERIA) {
      const question = request.questions[id] as ScoreQuestion
      expect(question.type).toBe('score')
      expect(question.criteria.length).toBeGreaterThanOrEqual(2)
      expect(question.criteria.length).toBeLessThanOrEqual(10)
      expect(question.criteria).toHaveLength(5)
      expect(question.criteria[0]).toContain(levels[0])
      expect(question.criteria[4]).toContain(levels[2])
    }
    expect(request.questions.unsound?.type).toBe('noul')
    expect(request.questions.fatal?.type).toBe('noul')
    const state = request.state as { paper: string; paperTruncated: boolean; firstReview: { summary: string } }
    expect(state.paper).toHaveLength(DECISION_TEXT_CHARS)
    expect(state.paperTruncated).toBe(true)
    expect(state.firstReview.summary).toBe('A sparse attention method.')
  })

  it('stays off until a decision model is picked, even with a default model', async () => {
    configure({ pickDecision: false })
    const r = review(4)
    const result = await withDecision(SOURCE, r)
    expect(result).toBe(r)
    expect(mocks.requestDecision).not.toHaveBeenCalled()
    expect(scoreReview(result, SOURCE).method).toBe('review')
  })

  it('falls back to the review ratings when the call fails', async () => {
    configure()
    mocks.requestDecision.mockRejectedValue(new MistaiError('UPSTREAM_HTTP_ERROR', 'down', { status: 503 }))
    const r = review(4)
    const result = await withDecision(SOURCE, r)
    expect(result).toBe(r)
    expect(scoreReview(result, SOURCE)).toMatchObject({ method: 'review', total: scoreReview(r, SOURCE).total })
  })

  it('falls back when an answer is missing', async () => {
    configure()
    const partial = response(4)
    delete partial.answers.fatal
    mocks.requestDecision.mockResolvedValue(partial)
    const r = review(4)
    expect(await withDecision(SOURCE, r)).toBe(r)
  })

  it('reports progress only when the decision model is asked', async () => {
    configure()
    mocks.requestDecision.mockResolvedValue(response(3))
    const onStart = vi.fn()
    await withDecision(SOURCE, review(), onStart)
    expect(onStart).toHaveBeenCalledTimes(1)
    configure({ pickDecision: false })
    await withDecision(SOURCE, review(), onStart)
    expect(onStart).toHaveBeenCalledTimes(1)
  })
})

describe('connection test', () => {
  it('asks for a model to be picked first', async () => {
    configure({ pickDecision: false })
    await expect(testDecisionModel()).resolves.toEqual({ error: 'configure' })
  })

  it('reports the model that answered, or why it failed', async () => {
    configure()
    mocks.requestDecision.mockResolvedValueOnce({ model: 'nimble', answers: { ready: { type: 'noul', noul: 0.9 } } })
    await expect(testDecisionModel()).resolves.toEqual({ model: 'nimble' })
    mocks.requestDecision.mockRejectedValueOnce(new MistaiError('UPSTREAM_HTTP_ERROR', 'not found', { status: 404 }))
    await expect(testDecisionModel()).resolves.toEqual({ error: 'model' })
  })
})

describe('saved results', () => {
  it('bumps the scorer version and still scores reviews saved without a judgement', () => {
    expect(SCORER_VERSION).toBe(2)
    const s = scoreReview(review(5), SOURCE)
    expect(s.method).toBe('review')
    expect(s.gates).toBeUndefined()
    expect(s.total).toBe(100)
  })

  it('ignores a damaged judgement and scores from the ratings', () => {
    const decision = judgementFromResponse(response(1))
    const damaged = { ...decision, criteria: { ...decision.criteria, clarity: undefined } } as unknown as ReviewResult['decision']
    expect(scoreReview({ ...review(5), decision: damaged }, SOURCE).method).toBe('review')
  })

  it('backs up the judgement so the score can be recomputed elsewhere', () => {
    const id = 'a'.repeat(64)
    const judged = { ...review(4), decision: judgementFromResponse(response(2, { unsound: 0.7, fatal: 0.2 })) }
    const paper: Paper = { id, name: 'p.pdf', size: 10, title: 'T', addedAt: '2026-01-01T00:00:00.000Z', state: 'done', review: judged }
    const projected = projectPaper(paper)
    const state = parseVaultState({
      v: 1, papers: { [id]: { updatedAt: 1, value: projected.papers } }, reviews: { [id]: { updatedAt: 1, value: projected.reviews } },
      studies: {}, tombstones: { papers: {}, reviews: {}, studies: {} },
    })
    const restored = state.reviews[id]!.value.review!
    expect(restored.decision).toEqual(judged.decision)
    expect(scoreReview(restored, SOURCE)).toEqual(scoreReview(judged, SOURCE))
  })

  it('rejects a backed-up judgement with the wrong number of levels', () => {
    const id = 'b'.repeat(64)
    const decision = judgementFromResponse(response(2))
    const broken = { ...decision, criteria: { ...decision.criteria, soundness: { probabilities: [1, 0, 0], confidence: 1 } } as Record<CriterionId, { probabilities: number[]; confidence: number }> }
    const paper: Paper = { id, name: 'p.pdf', size: 10, title: 'T', addedAt: '2026-01-01T00:00:00.000Z', state: 'done', review: { ...review(), decision: broken } }
    const projected = projectPaper(paper)
    expect(() => parseVaultState({
      v: 1, papers: { [id]: { updatedAt: 1, value: projected.papers } }, reviews: { [id]: { updatedAt: 1, value: projected.reviews } },
      studies: {}, tombstones: { papers: {}, reviews: {}, studies: {} },
    })).toThrow()
  })
})
