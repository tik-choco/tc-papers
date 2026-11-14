import { getPersistentNodeId } from '@tik-choco/mistai'
import { storage_add, storage_get } from '@tik-choco/mistlib-web'
import { createMistVaultTransport, createVault } from '@tik-choco/mistvault'
import { createNetworkNode, ensureMistStorage, NETWORK_NODE_KEY } from '../mist'
import { createVaultAdapter } from './adapter'

export const vault = createVault({
  adapter: createVaultAdapter(),
  transport: () => createMistVaultTransport({
    createNode: () => createNetworkNode(getPersistentNodeId(NETWORK_NODE_KEY)),
    storageAdd: async (name, bytes) => {
      await ensureMistStorage()
      return storage_add(name, bytes)
    },
    storageGet: async cid => {
      await ensureMistStorage()
      return storage_get(cid)
    },
  }),
})
