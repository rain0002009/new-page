import { useCallback, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Document } from '../core/model'
import { createChromeReadingListPort, type BrowserReadingListEntry } from '../core/reading-list-adapter'
import { READING_LIST_SYNC_ENABLED_KEY, readReadingListSyncEnabled } from '../core/reading-list-preferences'
import { filterUncollectedBrowserEntries } from '../core/reading-list-sync'

const browserReadingListKey = ['browserReadingList']

/**
 * Subscribes to native browser Reading List entries via React Query when runtime
 * support and the local linkage preference are enabled.
 */
export function useBrowserReadingList(doc: Document | null | undefined) {
  const queryClient = useQueryClient()
  const port = useMemo(() => createChromeReadingListPort(), [])

  const { data } = useQuery({
    queryKey: browserReadingListKey,
    enabled: port.supported,
    initialData: { enabled: false, entries: [] as BrowserReadingListEntry[] },
    queryFn: async () => {
      if (!port.supported) return { enabled: false, entries: [] as BrowserReadingListEntry[] }
      const syncEnabled = await readReadingListSyncEnabled()
      if (!syncEnabled) return { enabled: false, entries: [] as BrowserReadingListEntry[] }
      return { enabled: true, entries: await port.query() }
    },
  })

  useEffect(() => {
    if (!port.supported) return
    const invalidate = () => { void queryClient.invalidateQueries({ queryKey: browserReadingListKey }) }
    const unsubscribePort = port.subscribe(invalidate)
    const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && READING_LIST_SYNC_ENABLED_KEY in changes) invalidate()
    }
    const onRuntimeMessage = (message: { type?: string }) => {
      if (message?.type === 'changed') invalidate()
    }

    chrome.storage.onChanged.addListener(onStorageChanged)
    chrome.runtime.onMessage.addListener(onRuntimeMessage)
    return () => {
      unsubscribePort()
      chrome.storage.onChanged.removeListener(onStorageChanged)
      chrome.runtime.onMessage.removeListener(onRuntimeMessage)
    }
  }, [port, queryClient])

  const browserEntries = useMemo(() => {
    if (!port.supported || !data.enabled || !doc) return []
    return filterUncollectedBrowserEntries(data.entries, doc)
  }, [port.supported, data.enabled, data.entries, doc])

  const markBrowserRead = useCallback(async (url: string) => {
    if (!port.supported) return
    await port.markAsRead(url)
    await queryClient.invalidateQueries({ queryKey: browserReadingListKey })
  }, [port, queryClient])

  return {
    browserEntries,
    markBrowserRead,
  }
}
