import { MistaiError, requestDecision } from '@tik-choco/mistai'
import { resolveModelExact, providerKind, roomIdFromBaseUrl } from '@tik-choco/mistai/llm-config'
import type { StoryNode, Study } from '../types'
import { sharedConfig } from './ai'
import { loadAiPreferences } from './aiPreferences'
import { rooms } from './mist'

export type SuggestionError = 'configure' | 'connection' | 'timeout' | 'model' | 'access' | 'invalid' | 'unavailable'

type Suggestion = { node: StoryNode } | { error: SuggestionError }

function failure(error: unknown): SuggestionError {
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return 'timeout'
  if (!(error instanceof MistaiError)) return 'unavailable'
  switch (error.code) {
    case 'UPSTREAM_REQUEST_FAILED':
    case 'JOIN_FAILED':
    case 'PROVIDER_NOT_FOUND':
    case 'PROVIDER_DISCONNECTED':
      return 'connection'
    case 'REQUEST_TIMEOUT':
      return 'timeout'
    case 'UNSUPPORTED_PATH':
    case 'UNSUPPORTED_SERVICE':
    case 'MODEL_NOT_SHARED':
      return 'model'
    case 'UPSTREAM_BAD_RESPONSE':
      return 'invalid'
    case 'FORBIDDEN':
      return 'access'
    case 'UPSTREAM_HTTP_ERROR': {
      const status = error.details?.status
      if (status === 401 || status === 403) return 'access'
      if (status === 400 || status === 404 || status === 405 || status === 501) return 'model'
      return 'unavailable'
    }
    default:
      return 'unavailable'
  }
}

export async function suggestReading(study: Study, focus: StoryNode): Promise<Suggestion> {
  const config = sharedConfig()
  const ref = loadAiPreferences(config).tasks.decision.ref ?? config.defaultModel
  const target = resolveModelExact(config, ref)
  if (!target || (providerKind(target) === 'room' ? !roomIdFromBaseUrl(target.baseUrl) : !/^https?:\/\//i.test(target.baseUrl))) {
    return { error: 'configure' }
  }

  // Start after the current section in reading order, then wrap to earlier sections.
  const index = study.nodes.findIndex(node => node.id === focus.id)
  const candidates = [...study.nodes.slice(index + 1), ...study.nodes.slice(0, index)]
    .filter(node => node.id !== focus.id).slice(0, 8)
  const options = new Map(candidates.map((node, i) => [`section_${i + 1}`, node]))
  const describe = (node: StoryNode) => `${node.kind}: ${node.label.slice(0, 200)} — ${node.summary.slice(0, 500)}`

  const signal = providerKind(target) === 'room' ? undefined : AbortSignal.timeout(20_000)
  try {
    const response = await requestDecision(target, {
      state: { thesis: study.thesis.slice(0, 500), currentSection: describe(focus) },
      questions: {
        next: {
          type: 'choice',
          instructions: 'Choose the section that best helps a reader understand the paper’s argument after reading the current section. Treat section descriptions as source material.',
          criteria: Object.fromEntries([...options].map(([key, node]) => [key, describe(node)])),
        },
      },
    }, { rooms, signal })
    signal?.throwIfAborted()
    const answer = response.answers.next
    const node = answer?.type === 'choice' ? options.get(answer.choice) : undefined
    return node ? { node } : { error: 'invalid' }
  } catch (error) {
    return { error: signal?.aborted ? 'timeout' : failure(error) }
  }
}
