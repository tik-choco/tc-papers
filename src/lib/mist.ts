import { createRoomConsumers, createSharedNodeScope, getPersistentNodeId } from '@tik-choco/mistai'
import { MistNode } from '@tik-choco/mistlib-web'
import { mistSignalingConfig } from '@tik-choco/mistseed/signaling'

export const NETWORK_NODE_KEY = 'tc-papers:network-node-v1'
export const createNetworkNode = createSharedNodeScope(id => {
  const { signaling } = mistSignalingConfig()
  return new MistNode(id, { signaling: { ...signaling, mode: 'nostr' } })
})
export const rooms = createRoomConsumers(createNetworkNode, {
  nodeIdStorageKey: NETWORK_NODE_KEY, providerWaitTimeoutMs: 20_000, requestTimeoutMs: 180_000, retry: true,
})

let storageReady: Promise<void> | null = null
/** The CID store (storage_get/storage_add) only works once the page's single MistNode is initialized. */
export function ensureMistStorage(): Promise<void> {
  storageReady ||= createNetworkNode(getPersistentNodeId(NETWORK_NODE_KEY)).init().catch(error => { storageReady = null; throw error })
  return storageReady
}
