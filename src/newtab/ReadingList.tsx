import { useState } from 'react'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { BookmarkPlus, Check } from 'lucide-react'
import { tv } from 'tailwind-variants/lite'
import { active, children, todos, type Collection, type Document, type Link } from '../core/model'
import type { Act } from '../core/local-library-command'
import type { BrowserReadingListEntry } from '../core/reading-list-adapter'
import { Toast } from '../shared/Toast'
import { useDragItem } from './drag'
import { Empty } from './Library'
import { formStyles } from './form-styles'
import { Button, Modal, ModalPresence, SiteIcon, Tooltip } from './ui'
import SavedPageLink from './SavedPageLink'

const readingListStyles = tv({
  slots: {
    sections: 'flex flex-col gap-[24px]',
    sectionTitle: 'm-0 mb-[10px] px-[4px] text-[12px] font-semibold text-[#7a876c]',
    list: 'm-0 p-0 list-none flex flex-col gap-[1px] rounded-[16px] overflow-hidden bg-[#ffffff45] border border-solid border-[#fffefa]',
    row: 'relative flex items-center gap-[14px] px-[22px] py-[19px] min-h-[76px] bg-[#ffffff36] border-0 border-b border-solid border-[#e1e8d875] last:border-b-0 outline-offset-[-3px] transition-colors duration-200 hover:bg-[#f8ffefad] [@media(max-width:650px)]:px-[13px] [@media(max-width:650px)]:py-[17px] [@media(max-width:650px)]:gap-[10px]',
    complete: 'h-[22px] w-[22px] shrink-0 p-0 rounded-full border-[1.5px] border-solid border-[#c4cfb6] bg-[#ffffff8a] text-transparent hover:text-ui-sage hover:bg-[#e6eddd] focus-visible:text-ui-sage focus-visible:bg-[#e6eddd]',
    title: 'min-w-0 truncate flex-1 text-[14px] font-medium hover:text-ui-sage-deep [@media(max-width:650px)]:text-[12px]',
    saveButton: 'h-[28px] w-[28px] shrink-0 p-0 rounded-[7px] text-[#7a8a69] hover:text-ui-sage-deep hover:bg-[#e8f0dca6]',
  },
})
const styles = readingListStyles()
const fields = formStyles()

/** Saves a browser Reading List entry into an existing collection or creates one in the target space. */
export async function saveBrowserReadingToSpace(
  act: Act,
  doc: Document,
  spaceId: string,
  entry: { title: string; url: string },
  collectionId?: string,
): Promise<boolean> {
  const link = { title: entry.title.trim() || entry.url, url: entry.url }
  const targetCollection = collectionId ?? children(doc, spaceId).find(item => item.kind === 'collection')?.id
  return targetCollection
    ? act({ type: 'add-links', parentId: targetCollection, links: [link] })
    : act({ type: 'create-collection-with-link', parentId: spaceId, source: { kind: 'new', link } })
}

export type ReadingListProps = {
  doc: Document
  act: Act
  spaceId?: string
  browserEntries: BrowserReadingListEntry[]
  onMarkBrowserRead: (url: string) => Promise<void>
}

export function ReadingList({ doc, act, spaceId, browserEntries, onMarkBrowserRead }: ReadingListProps) {
  const links = todos(doc)
  const [savingEntry, setSavingEntry] = useState<BrowserReadingListEntry | null>(null)
  const [markingUrl, setMarkingUrl] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function handleMarkRead(url: string) {
    if (markingUrl) return
    setMarkingUrl(url)
    try {
      await onMarkBrowserRead(url)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试')
    } finally {
      setMarkingUrl(null)
    }
  }

  if (!links.length && !browserEntries.length) {
    return <Empty icon="reading-list" title="暂无待读" text="" />
  }

  return <>
    <div className={styles.sections()}>
      {links.length > 0 && (
        <SortableContext items={links.map(link => `todo:${link.id}`)} strategy={verticalListSortingStrategy}>
          <ul className={styles.list()} aria-label="已收藏待读">
            {links.map(link => <SavedReadingRow key={link.id} link={link} act={act} />)}
          </ul>
        </SortableContext>
      )}
      {browserEntries.length > 0 && (
        <section aria-label="浏览器阅读清单条目">
          <h2 className={styles.sectionTitle()}>浏览器阅读清单条目</h2>
          <ul className={styles.list()} aria-label="浏览器阅读清单条目">
            {browserEntries.map(entry => (
              <BrowserReadingRow
                key={entry.url}
                entry={entry}
                busy={markingUrl === entry.url}
                onMarkRead={() => void handleMarkRead(entry.url)}
                onSave={() => setSavingEntry(entry)}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
    <Toast message={error} onClose={() => setError('')} />
    <ModalPresence>
      {savingEntry && (
        <SaveBrowserReadingModal
          key={savingEntry.url}
          entry={savingEntry}
          doc={doc}
          defaultSpaceId={spaceId}
          act={act}
          onClose={() => setSavingEntry(null)}
        />
      )}
    </ModalPresence>
  </>
}

function SavedReadingRow({ link, act }: { link: Link; act: Act }) {
  const drag = useDragItem(`todo:${link.id}`, { kind: 'todo', entityId: link.id, title: link.title }, styles.row())
  return <li {...drag}>
    <Tooltip content="标为已读">
      <Button tone="custom" size="custom" className={styles.complete()} aria-label="标为已读" onClick={() => void act({ type: 'todo', id: link.id, value: false, intent: 'read' })}><Check size={15} /></Button>
    </Tooltip>
    <SiteIcon size="compact" className="opacity-85 [@media(max-width:650px)]:hidden" url={link.icon} title={link.title} />
    <SavedPageLink className={styles.title()} href={link.url}>{link.title}</SavedPageLink>
  </li>
}

function BrowserReadingRow({
  entry,
  busy,
  onMarkRead,
  onSave,
}: {
  entry: BrowserReadingListEntry
  busy: boolean
  onMarkRead: () => void
  onSave: () => void
}) {
  const drag = useDragItem(
    `browser-reading:${entry.url}`,
    { kind: 'browser-reading', entry: { title: entry.title, url: entry.url }, title: entry.title },
    styles.row(),
  )
  return <li {...drag}>
    <Tooltip content="标为已读">
      <Button tone="custom" size="custom" className={styles.complete()} aria-label="标为已读" aria-busy={busy} disabled={busy} onClick={onMarkRead}><Check size={15} /></Button>
    </Tooltip>
    <SiteIcon size="compact" className="opacity-85 [@media(max-width:650px)]:hidden" url="" title={entry.title || entry.url} />
    <SavedPageLink className={styles.title()} href={entry.url}>{entry.title || entry.url}</SavedPageLink>
    <Tooltip content="收藏到收藏块">
      <Button tone="custom" size="custom" className={styles.saveButton()} aria-label={`收藏 ${entry.title || entry.url}`} onClick={onSave}>
        <BookmarkPlus size={15} />
      </Button>
    </Tooltip>
  </li>
}

function SaveBrowserReadingModal({
  entry,
  doc,
  defaultSpaceId,
  act,
  onClose,
}: {
  entry: BrowserReadingListEntry
  doc: Document
  defaultSpaceId?: string
  act: Act
  onClose: () => void
}) {
  const spaces = active(doc).filter(item => item.kind === 'space')
  const initialSpace = spaces.find(item => item.id === defaultSpaceId)?.id ?? spaces[0]?.id ?? ''
  const [targetSpace, setTargetSpace] = useState(initialSpace)
  const collections = targetSpace ? children(doc, targetSpace).filter((item): item is Collection => item.kind === 'collection') : []
  const [targetCollection, setTargetCollection] = useState(() => collections[0]?.id ?? '')
  const [busy, setBusy] = useState(false)

  const selectedCollection = collections.some(c => c.id === targetCollection) ? targetCollection : ''

  function handleSpaceChange(nextSpaceId: string) {
    setTargetSpace(nextSpaceId)
    const nextCollections = children(doc, nextSpaceId).filter((item): item is Collection => item.kind === 'collection')
    setTargetCollection(nextCollections[0]?.id ?? '')
  }

  async function handleConfirm() {
    if (!targetSpace || busy) return
    setBusy(true)
    const success = await saveBrowserReadingToSpace(
      act,
      doc,
      targetSpace,
      entry,
      selectedCollection || undefined,
    )
    setBusy(false)
    if (success) onClose()
  }

  return <Modal title="收藏到收藏块" close={() => { if (!busy) onClose() }}>
    <div className="flex flex-col gap-[16px] text-[13px]">
      <label className={fields.label()}>
        空间
        <select className={fields.control()} aria-label="空间" disabled={busy} value={targetSpace} onChange={event => handleSpaceChange(event.target.value)}>
          {spaces.map(space => <option key={space.id} value={space.id}>{space.title}</option>)}
        </select>
      </label>
      <label className={fields.label()}>
        收藏块
        <select className={fields.control()} aria-label="收藏块" disabled={busy} value={selectedCollection} onChange={event => setTargetCollection(event.target.value)}>
          {collections.map(collection => <option key={collection.id} value={collection.id}>{collection.title}</option>)}
          <option value="">新建收藏块</option>
        </select>
      </label>
      <div className="flex justify-end gap-[8px]">
        <Button disabled={busy} onClick={onClose}>取消</Button>
        <Button tone="primary" disabled={busy || !targetSpace} onClick={() => void handleConfirm()}>确认收藏</Button>
      </div>
    </div>
  </Modal>
}
