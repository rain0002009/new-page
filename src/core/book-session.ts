import type { EpubTocItem, ParsedEpub } from './epub'
import { isActive, type Book, type Document } from './model'
import type { Snapshot } from './protocol'

export type ReadingPosition = {
  chapterIndex: number
  scrollRatio: number
  progress: number
}

export type BookSession = {
  book: Book
  epub: ParsedEpub
  expandedTocIds: string[]
  position: ReadingPosition
}

export type BookSessionDependencies = {
  readSnapshot: () => Promise<Snapshot>
  readBytes: (bookId: string) => Promise<Uint8Array | undefined>
  downloadBook: (sourceId: string, bookId: string) => Promise<void>
  parseBook: (bytes: Uint8Array, fileName: string) => ParsedEpub
  readExpandedTocIds: (bookId: string) => Promise<string[]>
}

function activeBook(document: Document | null, bookId: string): Book {
  const entity = document?.entities[bookId]
  if (entity?.kind !== 'book' || !isActive(document!, entity)) {
    throw new Error(entity?.purged ? '电子书已永久删除' : '电子书已删除或移入回收站')
  }
  return entity
}

export function restoreReadingPosition(epub: ParsedEpub, book: Book): ReadingPosition {
  const chapterIndex = Math.max(0, Math.min(epub.chapters.length - 1, book.chapterIndex))
  const scrollRatio = Math.max(0, Math.min(1, book.scrollRatio))
  const progress = Math.max(0, Math.min(100, Math.round(book.progress)))
  return { chapterIndex, scrollRatio, progress }
}

export async function loadBookSession(
  input: { bookId: string; sourceId: string },
  dependencies: BookSessionDependencies,
): Promise<BookSession> {
  if (!input.bookId || !input.sourceId) throw new Error('缺少电子书参数，请从收藏块重新打开')
  const snapshot = await dependencies.readSnapshot()
  if (snapshot.sourceId !== input.sourceId) throw new Error('收藏库已切换，请返回当前收藏库打开电子书')
  const book = activeBook(snapshot.document, input.bookId)

  let bytes = await dependencies.readBytes(book.id)
  if (!bytes) {
    if (book.storage === 'quark' && book.quarkFid) {
      await dependencies.downloadBook(input.sourceId, book.id)
      bytes = await dependencies.readBytes(book.id)
    } else {
      throw new Error('该电子书仅保存在原设备本地，当前设备无法读取')
    }
  }
  if (!bytes) throw new Error('无法读取电子书文件内容，请重试')

  const epub = dependencies.parseBook(bytes, book.fileName)
  const expandedTocIds = await dependencies.readExpandedTocIds(book.id)
  return { book, epub, expandedTocIds, position: restoreReadingPosition(epub, book) }
}

export type ProgressWriter = {
  schedule: (position: ReadingPosition) => void
  flush: () => Promise<void>
  dispose: () => void
}

export type ProgressWriterDependencies = {
  save: (position: ReadingPosition) => Promise<void>
  onSchedule?: (position: ReadingPosition) => void
  delay?: number
  setTimer?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void
}

export function createProgressWriter({
  save,
  onSchedule,
  delay = 300,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}: ProgressWriterDependencies): ProgressWriter {
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest: ReadingPosition | undefined

  async function flush(): Promise<void> {
    if (timer) {
      clearTimer(timer)
      timer = undefined
    }
    const position = latest
    latest = undefined
    if (position) await save(position)
  }

  return {
    schedule(position) {
      latest = position
      onSchedule?.(position)
      if (timer) clearTimer(timer)
      timer = setTimer(() => {
        timer = undefined
        void flush()
      }, delay)
    },
    flush,
    dispose() {
      if (timer) clearTimer(timer)
      timer = undefined
    },
  }
}
