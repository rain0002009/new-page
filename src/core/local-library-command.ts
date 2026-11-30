import type { Action } from './model'
import type { Snapshot } from './protocol'

export type LocalLibraryCommand = (action: Action) => Promise<boolean>

export type LocalLibraryCommandDependencies = {
  sourceId: () => string | null | undefined
  sendAction: (sourceId: string, action: Action) => Promise<{ snapshot?: Snapshot }>
  receiveSnapshot: (snapshot: Snapshot) => void
  reportError: (message: string) => void
}

export function createLocalLibraryCommand({
  sourceId,
  sendAction,
  receiveSnapshot,
  reportError,
}: LocalLibraryCommandDependencies): LocalLibraryCommand {
  return async action => {
    const activeSourceId = sourceId()
    if (!activeSourceId) {
      reportError('收藏库尚未加载')
      return false
    }

    try {
      const result = await sendAction(activeSourceId, action)
      if (result.snapshot) receiveSnapshot(result.snapshot)
      return true
    } catch (error) {
      reportError(error instanceof Error ? error.message : '操作失败')
      return false
    }
  }
}

export type Act = LocalLibraryCommand
