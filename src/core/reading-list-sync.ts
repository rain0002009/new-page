import { active, apply, todos, type Action, type Document } from './model'
import { isSupportedReadingListUrl, type BrowserReadingListEntry, type ReadingListEvent, type ReadingListPort } from './reading-list-adapter'
import { READING_LIST_BASELINE_KEY, type LocalPreferenceStorage } from './reading-list-preferences'

export type ReadingListBaselineStore = {
  load: (sourceId: string) => Promise<string[]>
  save: (sourceId: string, urls: string[]) => Promise<void>
  clearAll: () => Promise<void>
  copy: (fromSourceId: string, toSourceId: string) => Promise<void>
}

export function createChromeBaselineStore(
  storage?: LocalPreferenceStorage,
): ReadingListBaselineStore {
  const store = () => storage ?? chrome.storage.local
  const readMap = async (): Promise<Record<string, string[]>> => {
    const stored = await store().get(READING_LIST_BASELINE_KEY)
    const raw = stored[READING_LIST_BASELINE_KEY]
    if (!raw || typeof raw !== 'object') return {}
    const out: Record<string, string[]> = {}
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(value)) out[key] = value.filter((item): item is string => typeof item === 'string')
    }
    return out
  }

  return {
    load: async sourceId => [...((await readMap())[sourceId] ?? [])],
    save: async (sourceId, urls) => {
      const map = await readMap()
      map[sourceId] = [...new Set(urls)]
      await store().set({ [READING_LIST_BASELINE_KEY]: map })
    },
    clearAll: async () => {
      await store().set({ [READING_LIST_BASELINE_KEY]: {} })
    },
    copy: async (fromSourceId, toSourceId) => {
      const map = await readMap()
      if (!map[fromSourceId]) return
      map[toSourceId] = [...map[fromSourceId]]
      await store().set({ [READING_LIST_BASELINE_KEY]: map })
    },
  }
}

export type ReadingListCoordinatorDeps = {
  port: ReadingListPort
  baselines: ReadingListBaselineStore
  isEnabled: () => Promise<boolean>
  readActive: () => Promise<{ sourceId: string; doc: Document } | null>
  mutateActiveDoc: (mutator: (sourceId: string, doc: Document) => Document | null) => Promise<void>
}

type EchoExpectation = {
  kind: 'unread' | 'read' | 'removed' | 'title'
  title?: string
  expiresAt: number
}

function savedReadingMap(doc: Document): Map<string, string> {
  const map = new Map<string, string>()
  for (const link of todos(doc)) {
    if (!isSupportedReadingListUrl(link.url) || map.has(link.url)) continue
    map.set(link.url, link.title)
  }
  return map
}

function activeSavedUrls(doc: Document): Set<string> {
  const urls = new Set<string>()
  for (const entity of active(doc)) {
    if (entity.kind === 'link' && isSupportedReadingListUrl(entity.url)) urls.add(entity.url)
  }
  return urls
}

/**
 * Returns browser Reading List entries that are unread, use HTTP(S), and are not yet
 * saved in the active library, sorted newest-first by `creationTime`.
 */
export function filterUncollectedBrowserEntries(entries: BrowserReadingListEntry[], doc: Document): BrowserReadingListEntry[] {
  const saved = activeSavedUrls(doc)
  return entries
    .filter(entry => !entry.hasBeenRead && isSupportedReadingListUrl(entry.url) && !saved.has(entry.url))
    .sort((a, b) => b.creationTime - a.creationTime)
}

/** Indicates whether executing this action creates new links that should inherit Chrome unread marks. */
export function shouldInheritUnreadOnAction(action: Action): boolean {
  return (
    action.type === 'add-links' ||
    action.type === 'collect-tabs' ||
    (action.type === 'create-collection-with-link' && action.source.kind === 'new')
  )
}

/**
 * Marks newly created Saved Links whose URL is currently unread in the browser Reading List.
 */
export function applyUnreadMarksToNewLinks(before: Document, after: Document, unreadUrls: Set<string>): Document {
  if (!unreadUrls.size) return after
  let next = after
  for (const entity of active(after)) {
    if (entity.kind !== 'link' || before.entities[entity.id] || entity.todo) continue
    if (unreadUrls.has(entity.url)) {
      next = apply(next, { type: 'todo', id: entity.id, value: true })
    }
  }
  return next
}

function updateLinksForUrls(doc: Document, turnOn: Set<string>, turnOff: Set<string>): Document | null {
  if (!turnOn.size && !turnOff.size) return null
  let next = doc
  let changed = false
  for (const entity of active(doc)) {
    if (entity.kind !== 'link') continue
    if (turnOn.has(entity.url) && !entity.todo) {
      next = apply(next, { type: 'todo', id: entity.id, value: true })
      changed = true
    } else if (turnOff.has(entity.url) && entity.todo) {
      next = apply(next, { type: 'todo', id: entity.id, value: false })
      changed = true
    }
  }
  return changed ? next : null
}

function matchesEcho(expectation: EchoExpectation, event: ReadingListEvent): boolean {
  if (expectation.kind === 'removed') return event.kind === 'removed'
  if (expectation.kind === 'read') return event.kind === 'updated' && event.entry.hasBeenRead
  if (expectation.kind === 'unread') return (event.kind === 'added' || event.kind === 'updated') && !event.entry.hasBeenRead
  return event.kind === 'updated' && !event.entry.hasBeenRead && event.entry.title === expectation.title
}

/**
 * Coordinates bidirectional synchronization and Last-Seen Baseline reconciliation
 * between the active library's Saved Reading Items and the browser Reading List.
 */
export function createReadingListCoordinator({
  port,
  baselines,
  isEnabled,
  readActive,
  mutateActiveDoc,
}: ReadingListCoordinatorDeps) {
  let queue: Promise<void> = Promise.resolve()
  const echoes = new Map<string, EchoExpectation[]>()

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = queue.then(task)
    queue = next.catch(() => undefined)
    return next
  }

  const recordEcho = (url: string, expectation: Omit<EchoExpectation, 'expiresAt'>): EchoExpectation => {
    const now = Date.now()
    const item: EchoExpectation = { ...expectation, expiresAt: now + 3000 }
    const list = (echoes.get(url) ?? []).filter(entry => entry.expiresAt > now)
    list.push(item)
    echoes.set(url, list)
    return item
  }

  const dropEcho = (url: string, target: EchoExpectation) => {
    const list = echoes.get(url)
    if (!list) return
    const remaining = list.filter(item => item !== target)
    if (remaining.length) echoes.set(url, remaining)
    else echoes.delete(url)
  }

  const consumeEcho = (event: ReadingListEvent): boolean => {
    const now = Date.now()
    const list = (echoes.get(event.entry.url) ?? []).filter(item => item.expiresAt > now)
    const index = list.findIndex(item => matchesEcho(item, event))
    if (index < 0) {
      if (list.length) echoes.set(event.entry.url, list)
      else echoes.delete(event.entry.url)
      return false
    }
    list.splice(index, 1)
    if (list.length) echoes.set(event.entry.url, list)
    else echoes.delete(event.entry.url)
    return true
  }

  const writeThrough = async (
    url: string,
    expectation: Omit<EchoExpectation, 'expiresAt'>,
    operation: () => Promise<boolean>,
  ) => {
    const echo = recordEcho(url, expectation)
    const mutated = await operation()
    if (!mutated) dropEcho(url, echo)
  }

  const canSync = async () => port.supported && await isEnabled()

  const runReconcile = async () => {
    if (!await canSync()) return
    const current = await readActive()
    if (!current) return

    const browserEntries = await port.query()
    const chromeUnread = new Map<string, BrowserReadingListEntry>()
    for (const entry of browserEntries) {
      if (!entry.hasBeenRead && isSupportedReadingListUrl(entry.url)) chromeUnread.set(entry.url, entry)
    }

    const prevBaseline = new Set(await baselines.load(current.sourceId))
    const savedMap = savedReadingMap(current.doc)
    const activeUrls = activeSavedUrls(current.doc)

    const turnOn = new Set<string>()
    const turnOff = new Set<string>()
    const toAddChrome: [string, string][] = []
    const toMarkReadChrome: string[] = []
    const nextBaseline = new Set<string>()

    for (const [url, title] of savedMap) {
      if (chromeUnread.has(url)) {
        nextBaseline.add(url)
      } else if (prevBaseline.has(url)) {
        turnOff.add(url)
      } else {
        toAddChrome.push([url, title])
        nextBaseline.add(url)
      }
    }

    for (const url of chromeUnread.keys()) {
      if (savedMap.has(url)) continue
      if (prevBaseline.has(url)) {
        toMarkReadChrome.push(url)
      } else if (activeUrls.has(url)) {
        turnOn.add(url)
        nextBaseline.add(url)
      }
    }

    if (turnOn.size || turnOff.size) {
      await mutateActiveDoc((sourceId, doc) => {
        if (sourceId !== current.sourceId) return null
        return updateLinksForUrls(doc, turnOn, turnOff)
      })
    }

    for (const [url, title] of toAddChrome) await writeThrough(url, { kind: 'unread', title }, () => port.addUnread(url, title))
    for (const url of toMarkReadChrome) await writeThrough(url, { kind: 'read' }, () => port.markAsRead(url))
    await baselines.save(current.sourceId, [...nextBaseline])
  }

  const processBrowserEvent = async (event: ReadingListEvent) => {
    if (consumeEcho(event)) return
    if (!await canSync()) return
    if (!isSupportedReadingListUrl(event.entry.url)) return

    const current = await readActive()
    if (!current) return

    const baseline = new Set(await baselines.load(current.sourceId))
    const url = event.entry.url

    if (event.kind === 'removed' || event.entry.hasBeenRead) {
      await mutateActiveDoc((sourceId, doc) => {
        if (sourceId !== current.sourceId) return null
        return updateLinksForUrls(doc, new Set(), new Set([url]))
      })
      baseline.delete(url)
      await baselines.save(current.sourceId, [...baseline])
      return
    }

    // Ignore title/timestamp updates on entries already aligned in baseline so duplicate URLs stay independent.
    if (baseline.has(url)) return

    const activeUrls = activeSavedUrls(current.doc)
    if (!activeUrls.has(url)) return

    await mutateActiveDoc((sourceId, doc) => {
      if (sourceId !== current.sourceId) return null
      return updateLinksForUrls(doc, new Set([url]), new Set())
    })
    baseline.add(url)
    await baselines.save(current.sourceId, [...baseline])
  }

  return {
    syncDocumentMutation: (sourceId: string, before: Document, after: Document, action?: Action) =>
      enqueue(async () => {
        if (!await canSync()) return
        const beforeMap = savedReadingMap(before)
        const afterMap = savedReadingMap(after)
        const baseline = new Set(await baselines.load(sourceId))
        const markRead = action?.type === 'todo' && action.intent === 'read'

        for (const url of beforeMap.keys()) {
          if (afterMap.has(url)) continue
          baseline.delete(url)
          if (markRead) await writeThrough(url, { kind: 'read' }, () => port.markAsRead(url))
          else await writeThrough(url, { kind: 'removed' }, () => port.remove(url))
        }

        // Restoring from Recycle Bin must respect entries already marked read in Chrome.
        const chromeReadUrls = action?.type === 'restore'
          ? new Set((await port.query()).filter(entry => entry.hasBeenRead).map(entry => entry.url))
          : new Set<string>()
        const clearRestoredUrls = new Set<string>()

        for (const [url, title] of afterMap) {
          if (!beforeMap.has(url)) {
            if (chromeReadUrls.has(url)) {
              clearRestoredUrls.add(url)
              baseline.delete(url)
              continue
            }
            baseline.add(url)
            await writeThrough(url, { kind: 'unread', title }, () => port.addUnread(url, title))
          } else if (beforeMap.get(url) !== title) {
            await writeThrough(url, { kind: 'title', title }, () => port.updateTitle(url, title))
          }
        }

        if (clearRestoredUrls.size) {
          await mutateActiveDoc((activeSourceId, doc) => {
            if (activeSourceId !== sourceId) return null
            return updateLinksForUrls(doc, new Set(), clearRestoredUrls)
          })
        }

        await baselines.save(sourceId, [...baseline])
      }),

    reconcile: () => enqueue(runReconcile),

    setEnabled: (enabled: boolean) =>
      enqueue(async () => {
        if (!enabled) {
          echoes.clear()
          await baselines.clearAll()
          return
        }
        await runReconcile()
      }),

    copyBaseline: (fromSourceId: string, toSourceId: string) =>
      enqueue(() => baselines.copy(fromSourceId, toSourceId)),

    startListening: () => port.subscribe(event => { void enqueue(() => processBrowserEvent(event)) }),

    unreadUrls: async (): Promise<Set<string>> => {
      if (!await canSync()) return new Set()
      const entries = await port.query()
      return new Set(entries.filter(e => !e.hasBeenRead && isSupportedReadingListUrl(e.url)).map(e => e.url))
    },

    flush: () => queue,
  }
}
