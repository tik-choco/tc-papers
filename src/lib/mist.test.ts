import { expect, it, vi } from 'vitest'
import { createRoomConsumers } from '@tik-choco/mistai'
import { MistNode } from '@tik-choco/mistlib-web'
import { createNetworkNode } from './mist'

vi.mock('@tik-choco/mistai', async importOriginal => {
  const actual = await importOriginal<typeof import('@tik-choco/mistai')>()
  return { ...actual, createRoomConsumers: vi.fn(actual.createRoomConsumers) }
})
vi.mock('@tik-choco/mistlib-web', () => ({
  MistNode: vi.fn(class {
    init = vi.fn().mockResolvedValue(undefined)
    onEvent = vi.fn()
  }),
}))

it('enables failover by default for room consumers', () => {
  expect(createRoomConsumers).toHaveBeenCalledWith(createNetworkNode, expect.objectContaining({ retry: true }))
})

it('uses nostr_auto for the shared network node', async () => {
  await createNetworkNode('test-node').init()

  expect(MistNode).toHaveBeenCalledWith('test-node', expect.objectContaining({
    signaling: expect.objectContaining({ mode: 'nostr_auto' }),
  }))
})
