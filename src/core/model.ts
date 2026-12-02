import { z } from 'zod'

export const tagColors = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'] as const
export type TagColor = typeof tagColors[number]
const tagColorSchema = z.enum(tagColors)
const taggedFields = { tagIds: z.array(z.string().min(1).max(100)).max(100).optional() }

const base = {
  id: z.string().min(1).max(100), title: z.string().max(1000),
  parentId: z.string().nullable(), position: z.number().finite(),
  updatedAt: z.number().finite(), deletedAt: z.number().finite().nullable(),
  deletedBy: z.string().nullable(), purged: z.boolean(),
}
const entitySchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('profile'), seeApiKey: z.string().optional(), fluidAnimation: z.boolean().optional() }),
  z.object({ ...base, kind: z.literal('space') }),
  z.object({ ...base, ...taggedFields, kind: z.literal('collection'), collapsed: z.boolean() }),
  z.object({
    ...base,
    ...taggedFields,
    kind: z.literal('note'),
    body: z.string(),
    description: z.string().optional(),
    imageUrls: z.array(z.string().max(10_000)).optional(),
  }),
  z.object({
    ...base,
    ...taggedFields,
    kind: z.literal('book'),
    storage: z.enum(['local', 'quark']),
    fileName: z.string().max(1000),
    fileSize: z.number().finite().nonnegative().optional(),
    quarkFid: z.string().max(500).optional(),
    progress: z.number().finite().min(0).max(100),
    chapterIndex: z.number().int().nonnegative(),
    scrollRatio: z.number().finite().min(0).max(1),
  }),
  z.object({ ...base, ...taggedFields, kind: z.literal('link'), url: z.string().max(10_000), icon: z.string().max(250_000), note: z.string().max(20_000), todo: z.boolean(), todoPosition: z.number().finite().optional() }),
  z.object({
    ...base,
    kind: z.literal('share'),
    entityKind: z.enum(['note', 'collection']),
    entityId: z.string(),
    domain: z.string(),
    slug: z.string(),
    shortUrl: z.string(),
    expireAt: z.number().finite().nullable().optional(),
    hasPassword: z.boolean().optional(),
    includeNotes: z.boolean().optional(),
  }),
  z.object({ ...base, title: z.string().max(40).refine(value => Array.from(value).length <= 20), kind: z.literal('tag'), color: tagColorSchema }),
])
const documentSchema = z.object({
  format: z.literal('new-page'), version: z.literal(1),
  entities: z.record(z.string(), entitySchema),
})
export type Entity = z.infer<typeof entitySchema>
export type Link = Extract<Entity, { kind: 'link' }>
export type Note = Extract<Entity, { kind: 'note' }>
export type Book = Extract<Entity, { kind: 'book' }>
export type ShareRecord = Extract<Entity, { kind: 'share' }>
export type SavedItem = Link | Note | Book
export type Collection = Extract<Entity, { kind: 'collection' }>
export type Tag = Extract<Entity, { kind: 'tag' }>
export type TaggedEntity = Collection | Link | Note | Book
export function isSavedItem(entity: Entity | undefined | null): entity is SavedItem {
  return entity?.kind === 'link' || entity?.kind === 'note' || entity?.kind === 'book'
}
export function isTaggedEntity(entity: Entity | undefined | null): entity is TaggedEntity {
  return entity?.kind === 'collection' || isSavedItem(entity)
}
export type Document = z.infer<typeof documentSchema>
export type Conflict = {
  id: string; entityId: string; fields: string[]
  local: Entity | null; remote: Entity | null
  localParents: Entity[]; remoteParents: Entity[]
  localSpace?: Entity; remoteSpace?: Entity
}
export type LinkInput = { title: string; url: string; icon?: string; note?: string }
export type BookInput = {
  id: string
  title: string
  storage: 'local' | 'quark'
  fileName: string
  fileSize?: number
  quarkFid?: string
}
export type Action =
  | { type: 'add-space'; title: string; id?: string }
  | { type: 'add-collection'; parentId: string; title: string; id?: string }
  | { type: 'add-note'; parentId: string; id: string }
  | { type: 'add-book'; parentId: string; beforeId?: string } & BookInput
  | { type: 'add-books'; parentId: string; books: BookInput[]; beforeId?: string }
  | { type: 'create-collection-with-books'; parentId: string; title?: string; beforeId?: string; books: BookInput[] }
  | { type: 'add-links'; parentId: string; links: LinkInput[]; beforeId?: string }
  | { type: 'collect-tabs'; parentId: string; title: string; links: LinkInput[]; beforeId?: string; placement?: 'top' | 'end' }
  | { type: 'create-collection-with-link'; parentId: string; beforeId?: string; source: { kind: 'link'; id: string } | { kind: 'new'; link: LinkInput } }
  | { type: 'edit'; id: string; patch: { title?: string; url?: string; note?: string; body?: string; description?: string; imageUrls?: string[]; collapsed?: boolean; seeApiKey?: string; fluidAnimation?: boolean; storage?: 'local' | 'quark'; quarkFid?: string; fileName?: string; fileSize?: number; progress?: number; chapterIndex?: number; scrollRatio?: number } }
  | { type: 'todo'; id: string; value: boolean; intent?: 'read' | 'remove' }
  | { type: 'sort-todo'; id: string; beforeId?: string }
  | { type: 'move'; id: string; parentId: string | null; beforeId?: string }
  | { type: 'move-items'; ids: string[]; parentId: string; beforeId?: string }
  | { type: 'collect-items'; ids: string[]; parentId: string; title: string; beforeId?: string; placement?: 'top' | 'end' }
  | { type: 'delete-items'; ids: string[] }
  | { type: 'delete'; id: string }
  | { type: 'restore'; id: string }
  | { type: 'purge'; id: string }
  | { type: 'empty-trash' }
  | { type: 'add-share'; id: string; entityKind: 'note' | 'collection'; entityId: string; domain: string; slug: string; shortUrl: string; title: string; expireAt?: number | null; hasPassword?: boolean; includeNotes?: boolean }
  | { type: 'update-share'; id: string; title: string; expireAt?: number | null }
  | { type: 'delete-share'; id: string }
  | { type: 'add-tag'; id?: string; name: string; color: TagColor }
  | { type: 'edit-tag'; id: string; name: string; color: TagColor }
  | { type: 'delete-tag'; id: string }
  | { type: 'set-tags'; id: string; tagIds: string[] }

export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
}
export const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b)
export function normalizeTagName(value: string) {
  const name = value.trim()
  const length = Array.from(name).length
  if (!name) throw new Error('标签名称不能为空')
  if (length > 20) throw new Error('标签名称最多 20 个字符')
  return name
}
export function tagKey(tag: { title: string; color: TagColor }) {
  return `${tag.title}\u0000${tag.color}`
}
export type TagUsage = {
  entityId: string
  entityKind: 'collection' | 'link' | 'note' | 'book'
  title: string
  spaceId: string
  collectionId?: string
  path: string[]
}

export function tagIds(entity: TaggedEntity): string[] {
  return entity.tagIds ? [...new Set(entity.tagIds)] : []
}
export function tagUsagesByTag(doc: Document): Map<string, TagUsage[]> {
  const result = new Map<string, TagUsage[]>()
  const add = (usage: TagUsage, ids: string[]) => {
    for (const id of ids) {
      const list = result.get(id) ?? []
      list.push(usage)
      result.set(id, list)
    }
  }
  for (const space of children(doc, null).filter((e): e is Extract<Entity, { kind: 'space' }> => e.kind === 'space')) {
    for (const collection of children(doc, space.id).filter((e): e is Collection => e.kind === 'collection')) {
      add({ entityId: collection.id, entityKind: 'collection', title: collection.title, spaceId: space.id, path: [space.title, collection.title] }, tagIds(collection))
      for (const item of children(doc, collection.id).filter(isSavedItem)) {
        add({ entityId: item.id, entityKind: item.kind, title: item.title, spaceId: space.id, collectionId: collection.id, path: [space.title, collection.title, item.title] }, tagIds(item))
      }
    }
  }
  return result
}

export function tagUsages(doc: Document, tagId: string): TagUsage[] {
  return tagUsagesByTag(doc).get(tagId) ?? []
}

export function filterTagSelection(doc: Document, spaceId: string, selectedTagIds: string[]) {
  const selected = new Set(selectedTagIds)
  const result = new Map<string, SavedItem[]>()
  for (const collection of children(doc, spaceId).filter((e): e is Collection => e.kind === 'collection')) {
    const items = children(doc, collection.id).filter(isSavedItem)
    if (!selected.size) {
      if (items.length) result.set(collection.id, items)
      continue
    }
    const collectionMatches = tagIds(collection).some(id => selected.has(id))
    const matchedItems = collectionMatches ? items : items.filter(item => tagIds(item).some(id => selected.has(id)))
    if (collectionMatches || matchedItems.length) result.set(collection.id, matchedItems)
  }
  return result
}
export function savedUrl(value: string) {
  const url = new URL(value)
  // Keep historical URL schemes readable in existing snapshots and backups.
  // The extension itself targets Chrome; these addresses do not imply browser support.
  if (!['https:', 'http:', 'chrome:', 'edge:', 'about:', 'chrome-extension:', 'moz-extension:', 'file:'].includes(url.protocol)) throw new Error('请输入网页、浏览器页面、扩展页面或本地文件的网址')
  return url.href
}
export function pageLabel(value: string) {
  const url = new URL(value)
  return ['http:', 'https:'].includes(url.protocol) ? url.hostname : url.href
}
export function safeIcon(value: string) {
  if (value.startsWith('data:image/') && value.length < 250_000) return value
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : ''
  } catch { return '' }
}
export function readDocument(value: unknown): Document {
  const result = documentSchema.safeParse(value)
  if (!result.success) throw new Error('数据格式不兼容或已损坏，原数据未被覆盖')
  const doc = result.data
  if (doc.entities.profile?.kind !== 'profile' || doc.entities.profile.deletedAt !== null || doc.entities.profile.purged) throw new Error('数据缺少有效用户资料')
  const activeTagKeys = new Set<string>()
  for (const [id, entity] of Object.entries(doc.entities)) {
    if (id !== entity.id || id === '__proto__' || id === 'constructor') throw new Error('数据条目标识无效')
    if (entity.kind === 'tag') {
      if (entity.parentId !== null) throw new Error('标签不能放入空间或收藏块')
      if (!entity.purged) {
        entity.title = normalizeTagName(entity.title)
        const key = tagKey(entity)
        if (activeTagKeys.has(key)) throw new Error('标签身份重复')
        activeTagKeys.add(key)
      }
    }
    if (isTaggedEntity(entity) && entity.tagIds) {
      entity.tagIds = [...new Set(entity.tagIds)].filter(tagId => {
        const tag = doc.entities[tagId]
        return tag?.kind === 'tag' && isActive(doc, tag)
      })
    }
    if (entity.kind === 'link' && !entity.purged) {
      savedUrl(entity.url)
      entity.icon = safeIcon(entity.icon)
      entity.todoPosition ??= entity.position
    }
    const parent = entity.parentId ? doc.entities[entity.parentId] : null
    if ((isSavedItem(entity) && parent?.kind !== 'collection') ||
        (entity.kind === 'collection' && parent?.kind !== 'space') ||
        (['profile', 'space', 'share'].includes(entity.kind) && entity.parentId !== null)) throw new Error('数据的空间与收藏块关系无效')
  }
  if (!active(doc).some(e => e.kind === 'space')) throw new Error('数据必须至少包含一个空间')
  return doc
}
export function parents(doc: Document, entity: Entity): Entity[] {
  const result: Entity[] = []
  let current = entity.parentId ? doc.entities[entity.parentId] : null
  while (current) {
    result.push(current)
    current = current.parentId ? doc.entities[current.parentId] : null
  }
  return result
}
export function isActive(doc: Document, entity: Entity) {
  return entity.deletedAt === null && !entity.purged && parents(doc, entity).every(p => p.deletedAt === null && !p.purged)
}
export function active(doc: Document): Entity[] { return Object.values(doc.entities).filter(e => isActive(doc, e)).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)) }
export function children(doc: Document, parentId: string | null) { return active(doc).filter(e => e.parentId === parentId) }
export function todos(doc: Document): Link[] {
  return active(doc).filter((e): e is Link => e.kind === 'link' && e.todo).sort((a, b) =>
    (a.todoPosition ?? a.position) - (b.todoPosition ?? b.position) || a.id.localeCompare(b.id))
}
function common(kind: Entity['kind'], title: string, parentId: string | null, position = 1024) {
  return { id: kind === 'profile' ? 'profile' : crypto.randomUUID(), kind, title: title.trim() || '未命名', parentId, position, updatedAt: Date.now(), deletedAt: null, deletedBy: null, purged: false }
}
export function createDocument(nickname: string): Document {
  const profile = { ...common('profile', nickname, null), kind: 'profile' } as const
  const space = { ...common('space', '我的空间', null), kind: 'space' } as const
  const collection = { ...common('collection', '日常收藏', space.id), kind: 'collection', collapsed: false } as const
  return { format: 'new-page', version: 1, entities: { profile, [space.id]: space, [collection.id]: collection } }
}
function requireEntity(doc: Document, id: string, kind?: Entity['kind']) {
  const entity = doc.entities[id]
  if (!entity || !isActive(doc, entity) || (kind && entity.kind !== kind)) throw new Error('内容已改变，请刷新后重试')
  return entity
}
function requireTag(doc: Document, id: string) {
  const entity = requireEntity(doc, id)
  if (entity.kind !== 'tag') throw new Error('标签不存在')
  return entity
}
function requireTagged(doc: Document, id: string): TaggedEntity {
  const entity = requireEntity(doc, id)
  if (!isTaggedEntity(entity)) throw new Error('此内容不能添加标签')
  return entity
}
function requireSavedItems(doc: Document, ids: string[]): SavedItem[] {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw new Error('请选择要操作的收藏内容')
  return [...new Set(ids)].map(id => {
    const entity = requireEntity(doc, id)
    if (!isSavedItem(entity)) throw new Error('请选择收藏链接、笔记或电子书')
    return entity
  })
}
function createBookEntity(input: BookInput, parentId: string, position: number): Book {
  return {
    ...common('book', input.title || input.fileName.replace(/\.epub$/i, ''), parentId, position),
    id: input.id,
    kind: 'book',
    storage: input.storage,
    fileName: input.fileName,
    fileSize: input.fileSize,
    quarkFid: input.quarkFid,
    progress: 0,
    chapterIndex: 0,
    scrollRatio: 0,
  }
}
function appendPosition(doc: Document, parentId: string | null, kind: Entity['kind']) { return Math.max(0, ...children(doc, parentId).filter(e => e.kind === kind).map(e => e.position)) + 1024 }
function insertionPosition(siblings: Entity[], beforeId: string | undefined, now: number) {
  const index = beforeId ? siblings.findIndex(e => e.id === beforeId) : siblings.length
  if (index < 0) throw new Error('拖拽目标已改变')
  const between = () => index === siblings.length ? Math.max(0, siblings.at(-1)?.position ?? 0) + 1024 :
    ((siblings[index - 1]?.position ?? siblings[index].position - 2048) + siblings[index].position) / 2
  let position = between()
  // Concurrent edits and imports can share ranks; preserve the visible order
  // before inserting when no numeric gap remains.
  if (!Number.isFinite(position) || (index > 0 && position <= siblings[index - 1].position) ||
      (index < siblings.length && position >= siblings[index].position)) {
    siblings.forEach((entity, order) => { entity.position = (order + 1) * 1024; entity.updatedAt = now })
    position = between()
  }
  return position
}
export function apply(doc: Document, action: Action): Document {
  const next = readDocument(doc)
  const now = Date.now()
  const insertCollection = (parentId: string, title: string, beforeId?: string, id?: string) => {
    requireEntity(next, parentId, 'space')
    const siblings = children(next, parentId).filter(e => e.kind === 'collection')
    const position = insertionPosition(siblings, beforeId, now)
    const collection: Collection = { ...common('collection', title, parentId, position), id: id ?? crypto.randomUUID(), kind: 'collection', collapsed: false }
    next.entities[collection.id] = collection
    return collection
  }
  switch (action.type) {
    case 'add-space': {
      const entity = { ...common('space', action.title, null, appendPosition(next, null, 'space')), id: action.id ?? crypto.randomUUID(), kind: 'space' } as const
      next.entities[entity.id] = entity
      break
    }
    case 'add-collection': insertCollection(action.parentId, action.title, undefined, action.id); break
    case 'add-note': {
      const collection = requireEntity(next, action.parentId, 'collection') as Collection
      if (next.entities[action.id]) throw new Error('此笔记已存在，请重新创建')
      next.entities[action.id] = { ...common('note', '新笔记', collection.id, insertionPosition(children(next, collection.id), undefined, now)), id: action.id, kind: 'note', body: '' }
      collection.collapsed = false; collection.updatedAt = now
      break
    }
    case 'add-book': {
      const collection = requireEntity(next, action.parentId, 'collection') as Collection
      if (next.entities[action.id]) throw new Error('此电子书已存在，请重新创建')
      next.entities[action.id] = createBookEntity(action, collection.id, insertionPosition(children(next, collection.id), action.beforeId, now))
      collection.collapsed = false; collection.updatedAt = now
      break
    }
    case 'add-books': {
      if (!action.books.length) throw new Error('请选择要添加的电子书')
      const collection = requireEntity(next, action.parentId, 'collection') as Collection
      for (const input of action.books) {
        if (next.entities[input.id]) throw new Error('此电子书已存在，请重新创建')
        const position = insertionPosition(children(next, collection.id), action.beforeId, now)
        next.entities[input.id] = createBookEntity(input, collection.id, position)
      }
      collection.collapsed = false; collection.updatedAt = now
      break
    }
    case 'create-collection-with-books': {
      if (!action.books.length) throw new Error('请选择要添加的电子书')
      if (!children(next, action.parentId).some(e => e.kind === 'collection')) throw new Error('请先创建一个收藏块')
      const collection = insertCollection(action.parentId, action.title ?? '新收藏', action.beforeId)
      return apply(next, { type: 'add-books', parentId: collection.id, books: action.books })
    }
    case 'collect-tabs': {
      if (!action.links.length) throw new Error('当前窗口没有可收藏的网页')
      const first = children(next, action.parentId).find(e => e.kind === 'collection')
      const collection = insertCollection(action.parentId, action.title, action.beforeId ?? (action.placement === 'end' ? undefined : first?.id))
      return apply(next, { type: 'add-links', parentId: collection.id, links: action.links })
    }
    case 'create-collection-with-link': {
      if (!children(next, action.parentId).some(e => e.kind === 'collection')) throw new Error('请先创建一个收藏块')
      if (action.source.kind === 'link') {
        const link = requireEntity(next, action.source.id, 'link')
        const source = requireEntity(next, link.parentId!, 'collection')
        if (source.parentId !== action.parentId) throw new Error('链接不能跨空间移动')
      }
      const collection = insertCollection(action.parentId, '新收藏', action.beforeId)
      return apply(next, action.source.kind === 'link' ? { type: 'move', id: action.source.id, parentId: collection.id } : { type: 'add-links', parentId: collection.id, links: [action.source.link] })
    }
    case 'add-links': {
      if (!action.links.length) throw new Error('当前窗口没有可收藏的网页')
      const collection = requireEntity(next, action.parentId, 'collection') as Collection
      for (const input of action.links) {
        const url = savedUrl(input.url)
        const siblings = children(next, collection.id)
        const position = insertionPosition(siblings, action.beforeId, now)
        const link: Link = { ...common('link', input.title || pageLabel(url), collection.id, position), kind: 'link', url, icon: safeIcon(input.icon ?? ''), note: input.note ?? '', todo: false }
        next.entities[link.id] = link
      }
      collection.collapsed = false
      collection.updatedAt = now
      break
    }
    case 'edit': {
      const entity = requireEntity(next, action.id)
      if (action.patch.title !== undefined) entity.title = entity.kind === 'note' ? action.patch.title : action.patch.title.trim() || entity.title
      if (entity.kind === 'link') {
        if (action.patch.url !== undefined) entity.url = savedUrl(action.patch.url)
        if (action.patch.note !== undefined) entity.note = action.patch.note
      }
      if (entity.kind === 'collection' && action.patch.collapsed !== undefined) entity.collapsed = action.patch.collapsed
      if (entity.kind === 'note') {
        if (action.patch.body !== undefined) entity.body = action.patch.body
        if (action.patch.description !== undefined) entity.description = action.patch.description
        if (action.patch.imageUrls !== undefined) entity.imageUrls = [...action.patch.imageUrls]
      }
      if (entity.kind === 'book') {
        if (action.patch.storage !== undefined) entity.storage = action.patch.storage
        if (action.patch.quarkFid !== undefined) entity.quarkFid = action.patch.quarkFid || undefined
        if (action.patch.fileName !== undefined) entity.fileName = action.patch.fileName
        if (action.patch.fileSize !== undefined) entity.fileSize = action.patch.fileSize
        if (action.patch.progress !== undefined) entity.progress = Math.max(0, Math.min(100, Math.round(action.patch.progress)))
        if (action.patch.chapterIndex !== undefined) entity.chapterIndex = Math.max(0, Math.floor(action.patch.chapterIndex))
        if (action.patch.scrollRatio !== undefined) entity.scrollRatio = Math.max(0, Math.min(1, action.patch.scrollRatio))
      }
      if (entity.kind === 'profile') {
        if (action.patch.seeApiKey !== undefined) entity.seeApiKey = action.patch.seeApiKey.trim()
        if (action.patch.fluidAnimation !== undefined) entity.fluidAnimation = action.patch.fluidAnimation
      }
      entity.updatedAt = now
      break
    }
    case 'todo': {
      const entity = requireEntity(next, action.id, 'link') as Link
      if (action.value && !entity.todo) entity.todoPosition = Math.max(0, ...todos(next).map(e => e.todoPosition ?? e.position)) + 1024
      entity.todo = action.value; entity.updatedAt = now; break
    }
    case 'sort-todo': {
      const entity = requireEntity(next, action.id, 'link') as Link
      if (!entity.todo) throw new Error('此链接已不在阅读清单中')
      if (action.beforeId === entity.id) break
      const siblings = todos(next).filter(e => e.id !== entity.id)
      const index = action.beforeId ? siblings.findIndex(e => e.id === action.beforeId) : siblings.length
      if (index < 0) throw new Error('拖拽目标已改变')
      const position = (link: Link) => link.todoPosition ?? link.position
      entity.todoPosition = index === siblings.length ? (siblings.at(-1) ? position(siblings.at(-1)!) : 0) + 1024 :
        ((siblings[index - 1] ? position(siblings[index - 1]) : position(siblings[index]) - 2048) + position(siblings[index])) / 2
      // Legacy collections and concurrent edits can have equal ranks. Rebalance
      // only when no numeric gap remains, preserving the requested global order.
      if (!Number.isFinite(entity.todoPosition) ||
          (index > 0 && entity.todoPosition <= position(siblings[index - 1])) ||
          (index < siblings.length && entity.todoPosition >= position(siblings[index]))) {
        siblings.splice(index, 0, entity)
        siblings.forEach((link, order) => {
          const rank = (order + 1) * 1024
          if (link.todoPosition !== rank) { link.todoPosition = rank; link.updatedAt = now }
        })
      }
      entity.updatedAt = now
      break
    }
    case 'move': {
      const entity = requireEntity(next, action.id)
      if (entity.kind === 'profile') throw new Error('此内容不能移动')
      if (entity.kind === 'link' || entity.kind === 'note' || entity.kind === 'book') {
        if (!action.parentId || next.entities[action.parentId]?.kind !== 'collection') throw new Error('请拖入当前空间的收藏块，内容不能跨空间移动')
        const target = requireEntity(next, action.parentId!, 'collection') as Collection
        const source = next.entities[entity.parentId!]
        if (source.parentId !== target.parentId) throw new Error('内容不能跨空间移动')
        target.collapsed = false
      } else if (entity.parentId !== action.parentId) throw new Error('只能在原有区域内排序')
      const siblings = children(next, action.parentId).filter(e => (e.kind === entity.kind || (['link', 'note', 'book'].includes(entity.kind) && ['link', 'note', 'book'].includes(e.kind))) && e.id !== entity.id)
      entity.position = insertionPosition(siblings, action.beforeId, now)
      entity.parentId = action.parentId; entity.updatedAt = now
      break
    }
    case 'move-items': {
      const items = requireSavedItems(next, action.ids)
      const target = requireEntity(next, action.parentId, 'collection') as Collection
      for (const item of items) {
        const source = requireEntity(next, item.parentId!, 'collection')
        if (source.parentId !== target.parentId) throw new Error('收藏内容不能跨空间移动')
      }
      const selected = new Set(items.map(item => item.id))
      const original = children(next, target.id)
      if (action.beforeId && !original.some(item => item.id === action.beforeId)) throw new Error('拖拽目标已改变')
      // A selected anchor leaves with the batch; use its next stationary sibling.
      const anchor = action.beforeId && selected.has(action.beforeId)
        ? original.slice(original.findIndex(item => item.id === action.beforeId) + 1).find(item => !selected.has(item.id))?.id
        : action.beforeId
      const siblings = original.filter(item => !selected.has(item.id))
      for (const item of items) {
        item.position = insertionPosition(siblings, anchor, now)
        item.parentId = target.id; item.updatedAt = now
        siblings.splice(anchor ? siblings.findIndex(sibling => sibling.id === anchor) : siblings.length, 0, item)
      }
      target.collapsed = false; target.updatedAt = now
      break
    }
    case 'collect-items': {
      const items = requireSavedItems(next, action.ids)
      requireEntity(next, action.parentId, 'space')
      for (const item of items) {
        const source = requireEntity(next, item.parentId!, 'collection')
        if (source.parentId !== action.parentId) throw new Error('收藏内容不能跨空间移动')
      }
      const first = action.placement === 'end' ? undefined : children(next, action.parentId).find(item => item.kind === 'collection')?.id
      const collection = insertCollection(action.parentId, action.title, action.beforeId ?? first)
      return apply(next, { type: 'move-items', ids: items.map(item => item.id), parentId: collection.id })
    }
    case 'delete-items': {
      const items = requireSavedItems(next, action.ids)
      for (const item of items) {
        item.deletedAt = now; item.deletedBy = item.id; item.updatedAt = now
        if (item.kind === 'note' || item.kind === 'book') purgeEntity(item, now)
      }
      break
    }
    case 'delete': {
      const entity = requireEntity(next, action.id)
      if (entity.kind === 'tag') throw new Error('标签只能永久删除')
      if (entity.kind === 'profile') throw new Error('不能删除用户资料')
      if (entity.kind === 'space' && active(next).filter(e => e.kind === 'space').length <= 1) throw new Error('请至少保留一个空间')
      const affected = active(next).filter(e => e.id === entity.id || parents(next, e).some(p => p.id === entity.id))
      for (const item of affected) { item.deletedAt = now; item.deletedBy = entity.id; item.updatedAt = now }
      if (entity.kind === 'note' || entity.kind === 'book') purgeEntity(entity, now)
      break
    }
    case 'restore': {
      const entity = next.entities[action.id]
      if (!entity || entity.purged) throw new Error('内容已过保留期，无法恢复')
      const restoreGroup = (root: Entity) => {
        for (const p of parents(next, root).reverse()) if (p.deletedAt !== null) {
          if (p.purged) throw new Error('所属空间已过保留期，无法恢复')
          restoreGroup(next.entities[p.deletedBy ?? p.id] ?? p)
        }
        for (const item of Object.values(next.entities)) if (!item.purged && (item.id === root.id || item.deletedBy === root.id)) {
          item.deletedAt = null; item.deletedBy = null; item.updatedAt = now
        }
      }
      restoreGroup(entity)
      break
    }
    case 'purge': {
      const entity = next.entities[action.id]
      if (!entity || entity.kind === 'profile' || entity.purged) throw new Error('回收站内容已改变，请刷新后重试')
      if (entity.kind === 'tag') throw new Error('标签只能永久删除')
      if (entity.kind === 'space' && active(next).filter(e => e.kind === 'space').length <= 1 && entity.deletedAt === null) throw new Error('请至少保留一个空间')
      for (const item of Object.values(next.entities)) if (!item.purged && (item.id === entity.id || parents(next, item).some(parent => parent.id === entity.id))) {
        item.deletedAt ??= now
        item.deletedBy ??= entity.id
        purgeEntity(item, now)
      }
      break
    }
    case 'empty-trash': {
      const deleted = Object.values(next.entities).filter(item => !item.purged && !isActive(next, item))
      for (const item of deleted) {
        item.deletedAt ??= now
        item.deletedBy ??= item.id
        purgeEntity(item, now)
      }
      break
    }
    case 'add-share': {
      requireEntity(next, action.entityId, action.entityKind)
      const existing = Object.values(next.entities).find(e => e.kind === 'share' && !e.purged && e.entityId === action.entityId)
      if (existing) throw new Error(action.entityKind === 'collection' ? '此收藏块已生成过分享，不能重复分享' : '此笔记已生成过分享，不能重复分享')
      if (next.entities[action.id]) throw new Error('分享记录已存在')
      const share: ShareRecord = {
        ...common('share', action.title, null, 1024),
        id: action.id,
        kind: 'share',
        entityKind: action.entityKind,
        entityId: action.entityId,
        domain: action.domain,
        slug: action.slug,
        shortUrl: action.shortUrl,
        expireAt: action.expireAt ?? null,
        hasPassword: action.hasPassword ?? false,
        includeNotes: action.includeNotes,
      }
      next.entities[share.id] = share
      break
    }
    case 'update-share': {
      const entity = next.entities[action.id]
      if (!entity || entity.kind !== 'share' || entity.purged) throw new Error('分享记录不存在或已删除')
      entity.title = action.title.trim() || entity.title
      if (action.expireAt !== undefined) entity.expireAt = action.expireAt
      entity.updatedAt = now
      break
    }
    case 'add-tag': {
      const name = normalizeTagName(action.name)
      const duplicate = Object.values(next.entities).find(e => e.kind === 'tag' && !e.purged && e.title === name && e.color === action.color)
      if (duplicate) throw new Error('标签已存在')
      const id = action.id ?? crypto.randomUUID()
      if (next.entities[id]) throw new Error('标签已存在')
      next.entities[id] = { ...common('tag', name, null, appendPosition(next, null, 'tag')), id, kind: 'tag', color: action.color }
      break
    }
    case 'edit-tag': {
      const source = requireTag(next, action.id)
      const name = normalizeTagName(action.name)
      const target = Object.values(next.entities).find(e => e.kind === 'tag' && !e.purged && e.id !== source.id && e.title === name && e.color === action.color) as Tag | undefined
      source.title = name
      source.color = action.color
      source.updatedAt = now
      if (target) {
        for (const entity of Object.values(next.entities)) {
          if (entity.kind !== 'collection' && entity.kind !== 'link' && entity.kind !== 'note' && entity.kind !== 'book') continue
          entity.tagIds = [...new Set((entity.tagIds ?? []).map(id => id === target.id ? source.id : id))]
        }
        delete next.entities[target.id]
      }
      break
    }
    case 'delete-tag': {
      const tag = requireTag(next, action.id)
      tag.deletedAt = now
      tag.deletedBy = tag.id
      purgeEntity(tag, now)
      for (const entity of Object.values(next.entities)) {
        if (entity.kind !== 'collection' && entity.kind !== 'link' && entity.kind !== 'note' && entity.kind !== 'book') continue
        entity.tagIds = (entity.tagIds ?? []).filter(id => id !== tag.id)
      }
      break
    }
    case 'set-tags': {
      const target = requireTagged(next, action.id)
      if (!Array.isArray(action.tagIds) || action.tagIds.length > 100) throw new Error('标签数量无效')
      const unique = [...new Set(action.tagIds)]
      for (const id of unique) requireTag(next, id)
      target.tagIds = unique
      target.updatedAt = now
      break
    }
    case 'delete-share': {
      const entity = next.entities[action.id]
      if (!entity || entity.kind !== 'share' || entity.purged) throw new Error('分享记录不存在或已删除')
      entity.deletedAt = now
      entity.deletedBy = entity.id
      purgeEntity(entity, now)
      break
    }
  }
  return readDocument(next)
}
function purgeEntity(entity: Entity, now: number) {
  entity.purged = true; entity.updatedAt = now
  if (entity.kind !== 'tag') entity.title = ''
  if (entity.kind === 'link') { entity.url = ''; entity.icon = ''; entity.note = ''; entity.todo = false; entity.tagIds = [] }
  if (entity.kind === 'note') entity.tagIds = []
  if (entity.kind === 'book') { entity.tagIds = []; entity.fileName = ''; entity.fileSize = undefined; entity.quarkFid = undefined; entity.progress = 0; entity.chapterIndex = 0; entity.scrollRatio = 0 }
  if (entity.kind === 'collection') entity.tagIds = []

  if (entity.kind === 'note') { entity.body = ''; delete entity.description; delete entity.imageUrls }
  if (entity.kind === 'share') { entity.shortUrl = ''; entity.slug = ''; entity.domain = ''; entity.entityId = '' }
}
export function prune(doc: Document, now = Date.now()): Document {
  const next = structuredClone(doc)
  for (const e of Object.values(next.entities)) if (e.deletedAt !== null && now - e.deletedAt >= 30 * 86400_000 && !e.purged) {
    purgeEntity(e, now)
  }
  return next
}
