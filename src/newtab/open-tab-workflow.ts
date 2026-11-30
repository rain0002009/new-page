import type { OpenTab } from './tab-manager'

export type OpenTabLookup = {
  get: (tabId: number) => Promise<{ windowId: number; url?: string; pendingUrl?: string } | null>
  remove: (tabId: number) => Promise<void>
}

export type CollectAndCloseResult =
  | { saved: false }
  | { saved: true; failed: string[] }

export function createOpenTabWorkflow({ get, remove }: OpenTabLookup) {
  async function closeTabs(
    tabs: OpenTab[],
    pending: Map<number, OpenTab>,
    notify: (message: string) => void,
    mode: 'collect' | 'remove' = 'collect',
  ): Promise<string[]> {
    const failed: string[] = []
    for (const tab of tabs) {
      const snapshot = pending.get(tab.tabId) ?? tab
      try {
        const current = await get(snapshot.tabId)
        if (!current) {
          if (mode === 'collect') pending.delete(snapshot.tabId)
          continue
        }
        if ((current.pendingUrl || current.url) !== snapshot.url || current.windowId !== snapshot.windowId) {
          if (mode === 'collect') {
            pending.delete(snapshot.tabId)
            notify(`收藏已保存，原标签页已变化，已保留当前页面：${snapshot.title}`)
          } else {
            notify(`标签页已变化，已保留：${snapshot.title}`)
          }
          continue
        }
        await remove(snapshot.tabId)
        pending.delete(snapshot.tabId)
      } catch {
        if (mode === 'collect') {
          pending.set(snapshot.tabId, snapshot)
          notify(`已收藏，关闭未完成，无法关闭原标签页，请重试关闭：${snapshot.title}`)
        }
        failed.push(String(snapshot.tabId))
      }
    }
    return failed
  }

  async function collectAndCloseTabs(
    tabs: OpenTab[],
    pending: Map<number, OpenTab>,
    save: (unsaved: OpenTab[]) => Promise<boolean>,
    notify: (message: string) => void,
  ): Promise<CollectAndCloseResult> {
    const unsaved = tabs.filter(tab => !pending.has(tab.tabId))
    if (unsaved.length && !await save(unsaved)) return { saved: false }
    unsaved.forEach(tab => pending.set(tab.tabId, tab))
    return { saved: true, failed: await closeTabs(tabs, pending, notify, 'collect') }
  }

  return { closeTabs, collectAndCloseTabs }
}

export const openTabWorkflow = createOpenTabWorkflow({
  get: async tabId => {
    try {
      return await chrome.tabs.get(tabId)
    } catch (cause) {
      if (cause instanceof Error && /No tab with id/i.test(cause.message)) return null
      throw cause
    }
  },
  remove: tabId => chrome.tabs.remove(tabId),
})
