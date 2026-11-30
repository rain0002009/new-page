import { expect, test } from 'vitest'
import { createProgressWriter, loadBookSession, restoreReadingPosition } from '../../src/core/book-session'
import type { ParsedEpub } from '../../src/core/epub'
import { apply, createDocument, type Book, type Collection } from '../../src/core/model'
import type { Snapshot } from '../../src/core/protocol'

function fixture() {
  const initial = createDocument('测试')
  const collection = Object.values(initial.entities).find((entity): entity is Collection => entity.kind === 'collection')!
  const doc = apply(initial, {
    type: 'add-book',
    parentId: collection.id,
    id: 'book-1',
    title: '电子书',
    storage: 'quark',
    fileName: 'book.epub',
    quarkFid: 'fid-1',
  })
  const book = doc.entities['book-1'] as Book
  book.chapterIndex = 7
  book.scrollRatio = 2
  book.progress = 150
  return { doc, book }
}

function parsed(): ParsedEpub {
  return {
    title: '电子书',
    chapters: [
      { index: 0, id: 'c1', href: 'c1.xhtml', title: '一', weight: 1, mediaType: 'application/xhtml+xml' },
      { index: 1, id: 'c2', href: 'c2.xhtml', title: '二', weight: 2, mediaType: 'application/xhtml+xml' },
    ],
    toc: [],
    readEntry: () => undefined,
    readText: () => undefined,
    resolveHref: baseHref => ({ path: baseHref }),
  }
}

function snapshot(doc: Snapshot['document'], sourceId = 'local'): Snapshot {
  return { sourceId, document: doc, connection: null, status: 'local', error: '', lastSync: null, conflicts: [] }
}

test('Book session 下载夸克电子书并恢复受限阅读位置', async () => {
  const { doc } = fixture()
  let downloaded = false
  let bytes: Uint8Array | undefined
  const session = await loadBookSession({ bookId: 'book-1', sourceId: 'local' }, {
    readSnapshot: async () => snapshot(doc),
    readBytes: async () => bytes,
    downloadBook: async (sourceId, bookId) => {
      expect(sourceId).toBe('local')
      expect(bookId).toBe('book-1')
      downloaded = true
      bytes = new Uint8Array([1])
    },
    parseBook: () => parsed(),
    readExpandedTocIds: async () => ['toc-1'],
  })

  expect(downloaded).toBe(true)
  expect(session.expandedTocIds).toEqual(['toc-1'])
  expect(session.position).toEqual({ chapterIndex: 1, scrollRatio: 1, progress: 100 })
})

test('Book session 拒绝本地限定电子书的跨设备读取', async () => {
  const { doc } = fixture()
  const book = doc.entities['book-1'] as Book
  book.storage = 'local'
  book.quarkFid = undefined

  await expect(loadBookSession({ bookId: 'book-1', sourceId: 'local' }, {
    readSnapshot: async () => snapshot(doc),
    readBytes: async () => undefined,
    downloadBook: async () => { throw new Error('不应下载') },
    parseBook: () => parsed(),
    readExpandedTocIds: async () => [],
  })).rejects.toThrow('该电子书仅保存在原设备本地')
})

test('Book session 拒绝切换后的收藏库', async () => {
  const { doc } = fixture()
  await expect(loadBookSession({ bookId: 'book-1', sourceId: 'other' }, {
    readSnapshot: async () => snapshot(doc, 'local'),
    readBytes: async () => new Uint8Array([1]),
    downloadBook: async () => {},
    parseBook: () => parsed(),
    readExpandedTocIds: async () => [],
  })).rejects.toThrow('收藏库已切换')
})

test('Book progress writer 合并短时间位置更新', async () => {
  const saved: number[] = []
  const writer = createProgressWriter({
    save: async position => { saved.push(position.progress) },
    delay: 0,
  })

  writer.schedule({ chapterIndex: 0, scrollRatio: 0, progress: 10 })
  writer.schedule({ chapterIndex: 0, scrollRatio: 1, progress: 20 })
  await new Promise(resolve => setTimeout(resolve, 5))

  expect(saved).toEqual([20])
})

test('restoreReadingPosition 限制章节和百分比', () => {
  const { book } = fixture()
  expect(restoreReadingPosition(parsed(), book)).toEqual({ chapterIndex: 1, scrollRatio: 1, progress: 100 })
})
