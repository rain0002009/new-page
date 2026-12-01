export type BrowserReadingListEntry = {
  url: string
  title: string
  hasBeenRead: boolean
  creationTime: number
  lastUpdateTime: number
}

export type ReadingListEvent =
  | { kind: 'added'; entry: BrowserReadingListEntry }
  | { kind: 'updated'; entry: BrowserReadingListEntry }
  | { kind: 'removed'; entry: BrowserReadingListEntry }

export type ReadingListPort = {
  readonly supported: boolean
  query: () => Promise<BrowserReadingListEntry[]>
  /** Returns true when Chrome's Reading List was mutated; false on no-op/skip. */
  addUnread: (url: string, title: string) => Promise<boolean>
  /** Returns true when Chrome's Reading List was mutated; false on no-op/skip. */
  markAsRead: (url: string) => Promise<boolean>
  /** Returns true when Chrome's Reading List was mutated; false on no-op/skip. */
  remove: (url: string) => Promise<boolean>
  /** Returns true when Chrome's Reading List was mutated; false on no-op/skip. */
  updateTitle: (url: string, title: string) => Promise<boolean>
  subscribe: (listener: (event: ReadingListEvent) => void) => () => void
}

type ReadingListApi = typeof chrome.readingList

/**
 * Runtime check so environments without `chrome.readingList` (e.g. non-Chrome
 * ports or older runtimes) silently fall back to library-only reading lists.
 */
export function hasReadingListApi(runtime: typeof chrome | undefined = typeof chrome !== 'undefined' ? chrome : undefined): boolean {
  const api = runtime?.readingList
  return Boolean(
    api &&
    typeof api.query === 'function' &&
    typeof api.addEntry === 'function' &&
    typeof api.updateEntry === 'function' &&
    typeof api.removeEntry === 'function' &&
    api.onEntryAdded &&
    api.onEntryUpdated &&
    api.onEntryRemoved,
  )
}

/** Chrome's Reading List API only accepts `http:` and `https:` URLs. */
export function isSupportedReadingListUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function normalizeTitle(title: string, url: string): string {
  return title.trim() || url
}

function toEntry(raw: chrome.readingList.ReadingListEntry): BrowserReadingListEntry {
  return {
    url: raw.url,
    title: raw.title,
    hasBeenRead: Boolean(raw.hasBeenRead),
    creationTime: raw.creationTime,
    lastUpdateTime: raw.lastUpdateTime,
  }
}

async function withSupportedEntry(
  api: ReadingListApi,
  url: string,
  work: (existing: chrome.readingList.ReadingListEntry | undefined) => Promise<boolean>,
): Promise<boolean> {
  if (!isSupportedReadingListUrl(url)) return false
  const entries = await api.query({ url })
  return work(entries.find(entry => entry.url === url))
}

/**
 * Creates the single boundary adapter around `chrome.readingList`.
 * Always degrades to no-ops when the runtime lacks the Reading List API.
 */
export function createChromeReadingListPort(
  runtime: typeof chrome | undefined = typeof chrome !== 'undefined' ? chrome : undefined,
): ReadingListPort {
  if (!hasReadingListApi(runtime)) {
    return {
      supported: false,
      query: async () => [],
      addUnread: async () => false,
      markAsRead: async () => false,
      remove: async () => false,
      updateTitle: async () => false,
      subscribe: () => () => undefined,
    }
  }

  const api = runtime!.readingList

  return {
    supported: true,
    query: async () => {
      const entries = await api.query({})
      return entries.map(toEntry)
    },
    addUnread: (url, title) => withSupportedEntry(api, url, async existing => {
      const normalizedTitle = normalizeTitle(title, url)
      if (existing) {
        if (!existing.hasBeenRead && existing.title === normalizedTitle) return false
        await api.updateEntry({ url, title: normalizedTitle, hasBeenRead: false })
        return true
      }
      try {
        await api.addEntry({ url, title: normalizedTitle, hasBeenRead: false })
        return true
      } catch {
        // Handle concurrent entry creation between query and addEntry.
        const raced = (await api.query({ url })).find(entry => entry.url === url)
        if (!raced || (!raced.hasBeenRead && raced.title === normalizedTitle)) return false
        await api.updateEntry({ url, title: normalizedTitle, hasBeenRead: false })
        return true
      }
    }),
    markAsRead: url => withSupportedEntry(api, url, async existing => {
      if (!existing || existing.hasBeenRead) return false
      await api.updateEntry({ url, hasBeenRead: true })
      return true
    }),
    remove: url => withSupportedEntry(api, url, async existing => {
      if (!existing) return false
      return api.removeEntry({ url }).then(() => true, () => false)
    }),
    updateTitle: (url, title) => withSupportedEntry(api, url, async existing => {
      const normalizedTitle = normalizeTitle(title, url)
      if (!existing || existing.title === normalizedTitle) return false
      await api.updateEntry({ url, title: normalizedTitle })
      return true
    }),
    subscribe: listener => {
      const handleAdded = (entry: chrome.readingList.ReadingListEntry) => listener({ kind: 'added', entry: toEntry(entry) })
      const handleUpdated = (entry: chrome.readingList.ReadingListEntry) => listener({ kind: 'updated', entry: toEntry(entry) })
      const handleRemoved = (entry: chrome.readingList.ReadingListEntry) => listener({ kind: 'removed', entry: toEntry(entry) })
      api.onEntryAdded.addListener(handleAdded)
      api.onEntryUpdated.addListener(handleUpdated)
      api.onEntryRemoved.addListener(handleRemoved)
      return () => {
        api.onEntryAdded.removeListener(handleAdded)
        api.onEntryUpdated.removeListener(handleUpdated)
        api.onEntryRemoved.removeListener(handleRemoved)
      }
    },
  }
}
