import { beforeEach, expect, it, vi } from 'vitest'
import { createRoomConsumers } from '@tik-choco/mistai'
import { mistSignalingConfig } from '@tik-choco/mistseed/signaling'
import { createNetworkNode } from './mist'

const engine = vi.hoisted(() => ({ construct: vi.fn(), init: vi.fn<(config: unknown) => Promise<void>>() }))

vi.mock('@tik-choco/mistai', async importOriginal => {
  const actual = await importOriginal<typeof import('@tik-choco/mistai')>()
  return { ...actual, createRoomConsumers: vi.fn(actual.createRoomConsumers) }
})
vi.mock('@tik-choco/mistlib-web', () => ({
  MistNode: class {
    config: unknown
    constructor(id: string, config: unknown) { engine.construct(id, config); this.config = config }
    init() { return engine.init(this.config) }
    onEvent = vi.fn()
  },
}))
beforeEach(() => { vi.resetModules(); engine.init.mockReset().mockResolvedValue(undefined) })
const freshStorage = async () => (await import('./mist')).ensureMistStorage

it('enables failover by default for room consumers', () => {
  expect(createRoomConsumers).toHaveBeenCalledWith(createNetworkNode, expect.objectContaining({ retry: true }))
})

it('uses nostr_auto for the shared network node', async () => {
  await createNetworkNode('test-node').init()

  expect(engine.construct).toHaveBeenCalledWith('test-node', expect.objectContaining({
    signaling: expect.objectContaining({ mode: 'nostr_auto' }),
  }))
  expect(engine.init).toHaveBeenCalledTimes(1)
})

it('opens storage with plain nostr and the same invite when an older engine rejects nostr_auto', async () => {
  engine.init.mockRejectedValueOnce(new Error('mistlib-wasm rejected MistNode options.'))
  await (await freshStorage())()

  const { signaling } = mistSignalingConfig()
  expect(engine.init.mock.calls).toEqual([[{ signaling }], [{ signaling: { ...signaling, mode: 'nostr' } }]])
})

it('passes on other failures without changing the signaling mode, and can be retried', async () => {
  engine.init.mockRejectedValueOnce(new Error('wasm download failed'))
  const ensureStorage = await freshStorage()
  await expect(ensureStorage()).rejects.toThrow('wasm download failed')
  expect(engine.init).toHaveBeenCalledTimes(1)

  await ensureStorage()
  expect(engine.init).toHaveBeenLastCalledWith(mistSignalingConfig())
})
