import { createRoomConsumers, createSharedNodeScope, getPersistentNodeId } from '@tik-choco/mistai'
import { MistNode } from '@tik-choco/mistlib-web'
import { mistSignalingConfig } from '@tik-choco/mistseed/signaling'

export const NETWORK_NODE_KEY = 'tc-papers:network-node-v1'

/**
 * Engines before `nostr_auto` (mistlib 0.7.1) reject the whole config, which also blocks the local CID store:
 * storage needs an initialized node even though it needs no peers. Retry once with plain `nostr`, which meets
 * `nostr_auto` peers on the same relays with the same invite. Any other failure is passed on.
 */
class NetworkNode extends MistNode {
  override async init(): Promise<void> {
    try { await super.init() } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('rejected MistNode options')) throw error
      const { signaling } = mistSignalingConfig()
      Object.assign(this, { config: { signaling: { ...signaling, mode: 'nostr' } } })
      await super.init()
    }
  }
}
export const createNetworkNode = createSharedNodeScope(id => new NetworkNode(id, mistSignalingConfig()))
export const rooms = createRoomConsumers(createNetworkNode, {
  nodeIdStorageKey: NETWORK_NODE_KEY, providerWaitTimeoutMs: 20_000, requestTimeoutMs: 180_000, retry: true,
})

let storageReady: Promise<void> | null = null
/** The CID store (storage_get/storage_add) only works once the page's single MistNode is initialized. */
export function ensureMistStorage(): Promise<void> {
  storageReady ||= createNetworkNode(getPersistentNodeId(NETWORK_NODE_KEY)).init().catch(error => { storageReady = null; throw error })
  return storageReady
}
