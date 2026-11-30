import { expect, it, vi } from 'vitest'
import { createRoomConsumers } from '@tik-choco/mistai'
import { createNetworkNode } from './mist'

vi.mock('@tik-choco/mistai', async importOriginal => {
  const actual = await importOriginal<typeof import('@tik-choco/mistai')>()
  return { ...actual, createRoomConsumers: vi.fn(actual.createRoomConsumers) }
})
vi.mock('@tik-choco/mistlib-web', () => ({ MistNode: vi.fn() }))

it('enables failover by default for room consumers', () => {
  expect(createRoomConsumers).toHaveBeenCalledWith(createNetworkNode, expect.objectContaining({ retry: true }))
})
