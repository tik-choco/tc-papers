import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createVault: vi.fn((options: { transport: () => unknown }) => options),
  createTransport: vi.fn((options: {
    createNode: () => object
    storageAdd: (name: string, bytes: Uint8Array) => Promise<string>
    storageGet: (cid: string) => Promise<Uint8Array>
  }) => options),
  createNode: vi.fn(() => ({})),
  nodeId: vi.fn(() => 'persistent-node'),
  ensureStorage: vi.fn(() => Promise.resolve()),
  add: vi.fn(async () => 'stored-cid'),
  get: vi.fn(async () => new Uint8Array([1, 2])),
}))

vi.mock('@tik-choco/mistvault', () => ({ createVault: mocks.createVault, createMistVaultTransport: mocks.createTransport }))
vi.mock('@tik-choco/mistai', () => ({ getPersistentNodeId: mocks.nodeId }))
vi.mock('@tik-choco/mistlib-web', () => ({ storage_add: mocks.add, storage_get: mocks.get }))
vi.mock('../mist', () => ({ createNetworkNode: mocks.createNode, ensureMistStorage: mocks.ensureStorage, NETWORK_NODE_KEY: 'node-key' }))
vi.mock('./adapter', () => ({ createVaultAdapter: () => ({ app: 'tc-papers' }) }))

it('creates fresh shared handles lazily and initializes storage before reads and writes', async () => {
  await import('./index')
  expect(mocks.createNode).not.toHaveBeenCalled()
  expect(mocks.ensureStorage).not.toHaveBeenCalled()
  expect(mocks.createTransport).not.toHaveBeenCalled()

  mocks.createVault.mock.calls[0]![0].transport()
  const transport = mocks.createTransport.mock.calls[0]![0]
  const first = transport.createNode(), second = transport.createNode()
  expect(first).not.toBe(second)
  expect(mocks.nodeId).toHaveBeenCalledWith('node-key')
  expect(mocks.createNode.mock.calls).toEqual([['persistent-node'], ['persistent-node']])

  let ready!: () => void
  mocks.ensureStorage.mockReturnValue(new Promise<void>(resolve => { ready = resolve }))
  const bytes = new Uint8Array([9])
  const adding = transport.storageAdd('vault-blob', bytes), getting = transport.storageGet('stored-cid')
  expect(mocks.add).not.toHaveBeenCalled()
  expect(mocks.get).not.toHaveBeenCalled()
  ready()
  await expect(adding).resolves.toBe('stored-cid')
  await expect(getting).resolves.toEqual(new Uint8Array([1, 2]))
  expect(mocks.add).toHaveBeenCalledWith('vault-blob', bytes)
  expect(mocks.get).toHaveBeenCalledWith('stored-cid')
})
