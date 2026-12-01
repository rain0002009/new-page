import { describe, expect, it } from 'vitest'
import { apply, createDocument, todos, type Document } from '../../src/core/model'
import { createChromeReadingListPort, hasReadingListApi, isSupportedReadingListUrl, type BrowserReadingListEntry, type ReadingListEvent, type ReadingListPort } from '../../src/core/reading-list-adapter'
import { readReadingListSyncEnabled, saveReadingListSyncEnabled, type LocalPreferenceStorage } from '../../src/core/reading-list-preferences'
import { applyUnreadMarksToNewLinks, createReadingListCoordinator, filterUncollectedBrowserEntries, type ReadingListBaselineStore } from '../../src/core/reading-list-sync'

function createMemoryStorage(initial: Record<string, unknown> = {}): LocalPreferenceStorage {
  const store: Record<string, unknown> = { ...initial }
  return {
    get: async keys => {
      const list = Array.isArray(keys) ? keys : [keys]
      return Object.fromEntries(list.map(key => [key, store[key]]))
    },
    set: async items => {
      Object.assign(store, items)
    },
  }
}

function createFakeReadingListPort(options: { supported?: boolean; initial?: BrowserReadingListEntry[] } = {}) {
  const supported = options.supported ?? true
  const entries = new Map<string, BrowserReadingListEntry>((options.initial ?? []).map(e => [e.url, { ...e }]))
  const listeners = new Set<(event: ReadingListEvent) => void>()
  const calls: { op: string; url: string; title?: string }[] = []

  const emit = (event: ReadingListEvent) => {
    for (const listener of listeners) listener(event)
  }

  const port: ReadingListPort = {
    supported,
    query: async () => supported ? [...entries.values()].map(e => ({ ...e })) : [],
    addUnread: async (url, title) => {
      if (!supported || !isSupportedReadingListUrl(url)) return false
      calls.push({ op: 'addUnread', url, title })
      const now = Date.now()
      const existing = entries.get(url)
      if (existing) {
        if (!existing.hasBeenRead && existing.title === title) return false
        const next = { ...existing, title, hasBeenRead: false, lastUpdateTime: now }
        entries.set(url, next)
        emit({ kind: 'updated', entry: next })
        return true
      }
      const next: BrowserReadingListEntry = { url, title, hasBeenRead: false, creationTime: now, lastUpdateTime: now }
      entries.set(url, next)
      emit({ kind: 'added', entry: next })
      return true
    },
    markAsRead: async url => {
      if (!supported || !isSupportedReadingListUrl(url)) return false
      calls.push({ op: 'markAsRead', url })
      const existing = entries.get(url)
      if (!existing || existing.hasBeenRead) return false
      const next = { ...existing, hasBeenRead: true, lastUpdateTime: Date.now() }
      entries.set(url, next)
      emit({ kind: 'updated', entry: next })
      return true
    },
    remove: async url => {
      if (!supported || !isSupportedReadingListUrl(url)) return false
      calls.push({ op: 'remove', url })
      const existing = entries.get(url)
      if (!existing) return false
      entries.delete(url)
      emit({ kind: 'removed', entry: existing })
      return true
    },
    updateTitle: async (url, title) => {
      if (!supported || !isSupportedReadingListUrl(url)) return false
      calls.push({ op: 'updateTitle', url, title })
      const existing = entries.get(url)
      if (!existing || existing.title === title) return false
      const next = { ...existing, title, lastUpdateTime: Date.now() }
      entries.set(url, next)
      emit({ kind: 'updated', entry: next })
      return true
    },
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  return {
    port,
    entries,
    calls,
    externalAdd: (url: string, title: string, hasBeenRead = false) => {
      const now = Date.now()
      const entry: BrowserReadingListEntry = { url, title, hasBeenRead, creationTime: now, lastUpdateTime: now }
      entries.set(url, entry)
      emit({ kind: 'added', entry })
    },
    externalMarkRead: (url: string) => {
      const existing = entries.get(url)
      if (!existing) return
      const next = { ...existing, hasBeenRead: true, lastUpdateTime: Date.now() }
      entries.set(url, next)
      emit({ kind: 'updated', entry: next })
    },
    externalRemove: (url: string) => {
      const existing = entries.get(url)
      if (!existing) return
      entries.delete(url)
      emit({ kind: 'removed', entry: existing })
    },
  }
}

function createMemoryBaselineStore(): ReadingListBaselineStore {
  let map: Record<string, string[]> = {}
  return {
    load: async sourceId => [...(map[sourceId] ?? [])],
    save: async (sourceId, urls) => { map[sourceId] = [...urls] },
    clearAll: async () => { map = {} },
    copy: async (fromSourceId, toSourceId) => {
      if (map[fromSourceId]) map[toSourceId] = [...map[fromSourceId]]
    },
  }
}

function setupDocWithLinks(specs: { title: string; url: string; todo?: boolean }[]) {
  let doc = createDocument('Rain')
  doc = apply(doc, { type: 'add-space', id: 'space-1', title: '我的空间' })
  doc = apply(doc, { type: 'add-collection', id: 'col-1', parentId: 'space-1', title: '日常收藏' })
  doc = apply(doc, {
    type: 'add-links',
    parentId: 'col-1',
    links: specs.map(s => ({ title: s.title, url: s.url })),
  })
  const links = Object.values(doc.entities).filter(e => e.kind === 'link')
  for (let i = 0; i < specs.length; i++) {
    if (specs[i].todo) doc = apply(doc, { type: 'todo', id: links[i].id, value: true })
  }
  return doc
}

describe('Reading List browser adapter & preferences', () => {
  it('detects chrome.readingList availability safely at runtime and degrades when unavailable', async () => {
    expect(hasReadingListApi(undefined)).toBe(false)
    expect(hasReadingListApi({} as typeof chrome)).toBe(false)

    const unavailable = createChromeReadingListPort(undefined)
    expect(unavailable.supported).toBe(false)
    await expect(unavailable.query()).resolves.toEqual([])
    await expect(unavailable.addUnread('https://example.com', 'Example')).resolves.toBe(false)
    await expect(unavailable.markAsRead('https://example.com')).resolves.toBe(false)
    await expect(unavailable.remove('https://example.com')).resolves.toBe(false)
    await expect(unavailable.updateTitle('https://example.com', 'Updated')).resolves.toBe(false)
    expect(unavailable.subscribe(() => {})).toBeTypeOf('function')
  })

  it('filters unsupported protocols and accepts http/https only', () => {
    expect(isSupportedReadingListUrl('https://example.com/path?a=1')).toBe(true)
    expect(isSupportedReadingListUrl('http://localhost:3000/')).toBe(true)
    expect(isSupportedReadingListUrl('file:///Users/test/doc.md')).toBe(false)
    expect(isSupportedReadingListUrl('chrome://extensions/')).toBe(false)
    expect(isSupportedReadingListUrl('not-a-url')).toBe(false)
  })

  it('defaults reading list sync preference to enabled and persists local updates', async () => {
    const storage = createMemoryStorage()
    expect(await readReadingListSyncEnabled(storage)).toBe(true)
    await saveReadingListSyncEnabled(false, storage)
    expect(await readReadingListSyncEnabled(storage)).toBe(false)
    await saveReadingListSyncEnabled(true, storage)
    expect(await readReadingListSyncEnabled(storage)).toBe(true)
  })
})

describe('Reading List coordinator & reconciliation', () => {
  it('syncs card bookmark toggle (remove), page check (markAsRead), title edits, recycle bin, URL changes, and ignores file://', async () => {
    let activeDoc = setupDocWithLinks([
      { title: '文章 A', url: 'https://a.example/' },
      { title: '本地文档', url: 'file:///C:/notes/a.md' },
    ])
    const linkA = Object.values(activeDoc.entities).find(e => e.title === '文章 A')!
    const linkFile = Object.values(activeDoc.entities).find(e => e.title === '本地文档')!

    const fake = createFakeReadingListPort()
    const baselines = createMemoryBaselineStore()
    const storage = createMemoryStorage()

    const coordinator = createReadingListCoordinator({
      port: fake.port,
      baselines,
      isEnabled: () => readReadingListSyncEnabled(storage),
      mutateActiveDoc: async mutator => {
        const next = mutator('local', activeDoc)
        if (next) activeDoc = next
      },
      readActive: async () => ({ sourceId: 'local', doc: activeDoc }),
    })

    // 1. Bookmark ON adds unread to Chrome
    const before1 = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: linkA.id, value: true })
    await coordinator.syncDocumentMutation('local', before1, activeDoc, { type: 'todo', id: linkA.id, value: true })
    expect(fake.entries.get('https://a.example/')?.hasBeenRead).toBe(false)

    // 2. Non-HTTP(S) link is allowed locally and skips Chrome
    const beforeFile = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: linkFile.id, value: true })
    await coordinator.syncDocumentMutation('local', beforeFile, activeDoc, { type: 'todo', id: linkFile.id, value: true })
    expect(fake.entries.has('file:///C:/notes/a.md')).toBe(false)
    expect(todos(activeDoc).map(l => l.id)).toContain(linkFile.id)

    // 3. Title edit propagates to Chrome
    const beforeTitle = activeDoc
    activeDoc = apply(activeDoc, { type: 'edit', id: linkA.id, patch: { title: '文章 A 新标题' } })
    await coordinator.syncDocumentMutation('local', beforeTitle, activeDoc, { type: 'edit', id: linkA.id, patch: { title: '文章 A 新标题' } })
    expect(fake.entries.get('https://a.example/')?.title).toBe('文章 A 新标题')

    // 4. URL edit removes old URL and adds new URL
    const beforeUrl = activeDoc
    activeDoc = apply(activeDoc, { type: 'edit', id: linkA.id, patch: { url: 'https://a-new.example/' } })
    await coordinator.syncDocumentMutation('local', beforeUrl, activeDoc, { type: 'edit', id: linkA.id, patch: { url: 'https://a-new.example/' } })
    expect(fake.entries.has('https://a.example/')).toBe(false)
    expect(fake.entries.get('https://a-new.example/')?.hasBeenRead).toBe(false)

    // 5. Delete into recycle bin removes from Chrome; restore re-adds
    const beforeDel = activeDoc
    activeDoc = apply(activeDoc, { type: 'delete', id: linkA.id })
    await coordinator.syncDocumentMutation('local', beforeDel, activeDoc, { type: 'delete', id: linkA.id })
    expect(fake.entries.has('https://a-new.example/')).toBe(false)

    const beforeRestore = activeDoc
    activeDoc = apply(activeDoc, { type: 'restore', id: linkA.id })
    await coordinator.syncDocumentMutation('local', beforeRestore, activeDoc, { type: 'restore', id: linkA.id })
    expect(fake.entries.get('https://a-new.example/')?.hasBeenRead).toBe(false)

    // 6. Clicking check in Reading List page marks Chrome as read (hasBeenRead: true)
    const beforeRead = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: linkA.id, value: false, intent: 'read' })
    await coordinator.syncDocumentMutation('local', beforeRead, activeDoc, { type: 'todo', id: linkA.id, value: false, intent: 'read' })
    expect(fake.entries.get('https://a-new.example/')?.hasBeenRead).toBe(true)

    // 7. Re-add and toggle OFF from Link Card removes from Chrome (removeEntry)
    const beforeReadd = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: linkA.id, value: true })
    await coordinator.syncDocumentMutation('local', beforeReadd, activeDoc, { type: 'todo', id: linkA.id, value: true })
    expect(fake.entries.get('https://a-new.example/')?.hasBeenRead).toBe(false)

    const beforeRemove = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: linkA.id, value: false, intent: 'remove' })
    await coordinator.syncDocumentMutation('local', beforeRemove, activeDoc, { type: 'todo', id: linkA.id, value: false, intent: 'remove' })
    expect(fake.entries.has('https://a-new.example/')).toBe(false)
  })

  it('keeps duplicate URL links independent inside extension, suppresses self-echo, and clears all on Chrome external read/remove', async () => {
    let activeDoc = setupDocWithLinks([
      { title: 'React 1', url: 'https://react.dev/' },
      { title: 'React 2', url: 'https://react.dev/' },
    ])
    const [link1, link2] = Object.values(activeDoc.entities).filter(e => e.kind === 'link')
    const fake = createFakeReadingListPort()
    const baselines = createMemoryBaselineStore()
    const storage = createMemoryStorage()

    const coordinator = createReadingListCoordinator({
      port: fake.port,
      baselines,
      isEnabled: () => readReadingListSyncEnabled(storage),
      mutateActiveDoc: async mutator => {
        const next = mutator('local', activeDoc)
        if (next) activeDoc = next
      },
      readActive: async () => ({ sourceId: 'local', doc: activeDoc }),
    })
    const stop = coordinator.startListening()

    // Adding link1 pushes to Chrome, self-echo must NOT light up link2
    const b1 = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: link1.id, value: true })
    await coordinator.syncDocumentMutation('local', b1, activeDoc, { type: 'todo', id: link1.id, value: true })
    await coordinator.flush()

    expect(activeDoc.entities[link1.id]).toMatchObject({ todo: true })
    expect(activeDoc.entities[link2.id]).toMatchObject({ todo: false })
    expect(fake.entries.get('https://react.dev/')?.hasBeenRead).toBe(false)

    // Adding link2 too; removing link1 leaves link2 ON and keeps Chrome entry
    const b2 = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: link2.id, value: true })
    await coordinator.syncDocumentMutation('local', b2, activeDoc, { type: 'todo', id: link2.id, value: true })
    const b3 = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: link1.id, value: false, intent: 'read' })
    await coordinator.syncDocumentMutation('local', b3, activeDoc, { type: 'todo', id: link1.id, value: false, intent: 'read' })
    await coordinator.flush()

    expect(fake.entries.get('https://react.dev/')?.hasBeenRead).toBe(false)
    expect(activeDoc.entities[link2.id]).toMatchObject({ todo: true })

    // Re-add link1, then external Chrome markAsRead clears BOTH link1 and link2
    const b4 = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: link1.id, value: true })
    await coordinator.syncDocumentMutation('local', b4, activeDoc, { type: 'todo', id: link1.id, value: true })
    fake.externalMarkRead('https://react.dev/')
    await coordinator.flush()

    expect(activeDoc.entities[link1.id]).toMatchObject({ todo: false })
    expect(activeDoc.entities[link2.id]).toMatchObject({ todo: false })
    stop()
  })

  it('reconciles via Last-Seen Baseline across Cloud Sync pulls, offline Chrome changes, and toggle disable/enable', async () => {
    let activeDoc = setupDocWithLinks([
      { title: '基线内离线已读', url: 'https://read-offline.example/', todo: true },
      { title: '云端新加待读', url: 'https://cloud-added.example/', todo: true },
      { title: '本地已收藏待点亮', url: 'https://chrome-added.example/', todo: false },
      { title: '云端已取消待读', url: 'https://cloud-cleared.example/', todo: false },
    ])
    const fake = createFakeReadingListPort({
      initial: [
        // read-offline was read offline (hasBeenRead: true)
        { url: 'https://read-offline.example/', title: '基线内离线已读', hasBeenRead: true, creationTime: 1, lastUpdateTime: 2 },
        // chrome-added was newly added in Chrome while offline
        { url: 'https://chrome-added.example/', title: 'Chrome 新增', hasBeenRead: false, creationTime: 3, lastUpdateTime: 3 },
        // cloud-cleared was still unread in Chrome, but Cloud Sync cleared it from doc
        { url: 'https://cloud-cleared.example/', title: '云端已取消待读', hasBeenRead: false, creationTime: 4, lastUpdateTime: 4 },
      ],
    })
    const baselines = createMemoryBaselineStore()
    await baselines.save('cloud-1', ['https://read-offline.example/', 'https://cloud-cleared.example/'])
    const storage = createMemoryStorage()

    const coordinator = createReadingListCoordinator({
      port: fake.port,
      baselines,
      isEnabled: () => readReadingListSyncEnabled(storage),
      mutateActiveDoc: async mutator => {
        const next = mutator('cloud-1', activeDoc)
        if (next) activeDoc = next
      },
      readActive: async () => ({ sourceId: 'cloud-1', doc: activeDoc }),
    })

    await coordinator.reconcile()

    const byUrl = (url: string) => Object.values(activeDoc.entities).find(e => e.kind === 'link' && e.url === url)!
    expect(byUrl('https://read-offline.example/')).toMatchObject({ todo: false })
    expect(byUrl('https://cloud-added.example/')).toMatchObject({ todo: true })
    expect(byUrl('https://chrome-added.example/')).toMatchObject({ todo: true })
    expect(byUrl('https://cloud-cleared.example/')).toMatchObject({ todo: false })

    expect(fake.entries.get('https://cloud-added.example/')?.hasBeenRead).toBe(false)
    expect(fake.entries.get('https://cloud-cleared.example/')?.hasBeenRead).toBe(true)
    expect(new Set(await baselines.load('cloud-1'))).toEqual(new Set(['https://cloud-added.example/', 'https://chrome-added.example/']))

    // Disabling sync clears baseline and stops syncing; re-enabling reconciles cleanly without deleting local items
    await saveReadingListSyncEnabled(false, storage)
    await coordinator.setEnabled(false)
    expect(await baselines.load('cloud-1')).toEqual([])

    fake.externalRemove('https://cloud-added.example/')
    await coordinator.reconcile()
    expect(byUrl('https://cloud-added.example/')).toMatchObject({ todo: true })

    await saveReadingListSyncEnabled(true, storage)
    await coordinator.setEnabled(true)
    expect(fake.entries.get('https://cloud-added.example/')?.hasBeenRead).toBe(false)
    expect(byUrl('https://cloud-added.example/')).toMatchObject({ todo: true })
  })

  it('filters uncollected unread browser entries sorted newest first and inherits marks only for newly added links', () => {
    const before = setupDocWithLinks([
      { title: '已收藏未待读', url: 'https://saved.example/', todo: false },
    ])
    const entries: BrowserReadingListEntry[] = [
      { url: 'https://saved.example/', title: '已收藏', hasBeenRead: false, creationTime: 100, lastUpdateTime: 100 },
      { url: 'https://read.example/', title: '已读条目', hasBeenRead: true, creationTime: 300, lastUpdateTime: 300 },
      { url: 'https://older.example/', title: '较早未收藏', hasBeenRead: false, creationTime: 150, lastUpdateTime: 150 },
      { url: 'https://newer.example/', title: '最新未收藏', hasBeenRead: false, creationTime: 250, lastUpdateTime: 250 },
      { url: 'chrome://settings/', title: '不支持协议', hasBeenRead: false, creationTime: 400, lastUpdateTime: 400 },
    ]
    expect(filterUncollectedBrowserEntries(entries, before).map(e => e.url)).toEqual([
      'https://newer.example/',
      'https://older.example/',
    ])

    const after = apply(before, {
      type: 'add-links',
      parentId: 'col-1',
      links: [
        { title: '最新未收藏', url: 'https://newer.example/' },
        { title: '普通标签页', url: 'https://normal.example/' },
      ],
    })
    const inherited = applyUnreadMarksToNewLinks(before, after, new Set(['https://saved.example/', 'https://newer.example/']))
    const savedExisting = Object.values(inherited.entities).find(e => e.title === '已收藏未待读')!
    const newlySaved = Object.values(inherited.entities).find(e => e.title === '最新未收藏')!
    const normalSaved = Object.values(inherited.entities).find(e => e.title === '普通标签页')!

    expect(savedExisting).toMatchObject({ todo: false })
    expect(newlySaved).toMatchObject({ todo: true })
    expect(normalSaved).toMatchObject({ todo: false })
  })

  it('does not overwrite Chrome hasBeenRead: true when restoring from Recycle Bin, and clears stale no-op echo expectations', async () => {
    let activeDoc = setupDocWithLinks([{ title: '回收站测试', url: 'https://restored.example/', todo: true }])
    const link = Object.values(activeDoc.entities).find(e => e.title === '回收站测试')!
    const fake = createFakeReadingListPort({
      initial: [{ url: 'https://restored.example/', title: '回收站测试', hasBeenRead: true, creationTime: 1, lastUpdateTime: 2 }],
    })
    const baselines = createMemoryBaselineStore()
    const storage = createMemoryStorage()
    const coordinator = createReadingListCoordinator({
      port: fake.port,
      baselines,
      isEnabled: () => readReadingListSyncEnabled(storage),
      mutateActiveDoc: async mutator => {
        const next = mutator('local', activeDoc)
        if (next) activeDoc = next
      },
      readActive: async () => ({ sourceId: 'local', doc: activeDoc }),
    })
    const stop = coordinator.startListening()

    // Delete (no-op remove since entry exists? Wait: let's test restore when Chrome has hasBeenRead: true)
    const beforeDel = activeDoc
    activeDoc = apply(activeDoc, { type: 'delete', id: link.id })
    await coordinator.syncDocumentMutation('local', beforeDel, activeDoc, { type: 'delete', id: link.id })
    // Re-insert read entry in Chrome (simulating user read it while deleted)
    fake.externalAdd('https://restored.example/', '回收站测试', true)
    await coordinator.flush()

    const beforeRestore = activeDoc
    activeDoc = apply(activeDoc, { type: 'restore', id: link.id })
    await coordinator.syncDocumentMutation('local', beforeRestore, activeDoc, { type: 'restore', id: link.id })
    await coordinator.flush()

    // Chrome entry remains hasBeenRead: true and restored link mark is cleared to match
    expect(fake.entries.get('https://restored.example/')?.hasBeenRead).toBe(true)
    expect(activeDoc.entities[link.id]).toMatchObject({ todo: false })

    // No-op markAsRead on missing URL does not swallow subsequent external add
    const missingDoc = setupDocWithLinks([{ title: '未进过 Chrome', url: 'https://missing.example/', todo: true }])
    const missingLink = Object.values(missingDoc.entities).find(e => e.title === '未进过 Chrome')!
    activeDoc = missingDoc
    const beforeMissingRead = activeDoc
    activeDoc = apply(activeDoc, { type: 'todo', id: missingLink.id, value: false, intent: 'read' })
    await coordinator.syncDocumentMutation('local', beforeMissingRead, activeDoc, { type: 'todo', id: missingLink.id, value: false, intent: 'read' })
    fake.externalAdd('https://missing.example/', '未进过 Chrome', false)
    await coordinator.flush()
    expect(activeDoc.entities[missingLink.id]).toMatchObject({ todo: true })

    stop()
  })
})
