import type { Action, Document, ShareRecord } from './model'
import { collectionToMarkdown, createTextShare, deleteTextShare, updateTextShare, validateTextShareLength, type CreateTextShareParams, type DeleteTextShareParams, type UpdateTextShareParams } from './see'

export type ShareContentSelection = {
  entityKind: 'note' | 'collection'
  entityId: string
  includeNotes?: boolean
  missingMessage?: string
}

export type ShareContentResult =
  | { ok: true; content: string; itemCount: number; noteCount: { shared: number; unshared: number } }
  | { ok: false; error: string; itemCount: number; noteCount: { shared: number; unshared: number } }

export function readShareContent(doc: Document, selection: ShareContentSelection): ShareContentResult {
  const emptyNotes = { shared: 0, unshared: 0 }
  const entity = doc.entities[selection.entityId]
  const missingMessage = selection.missingMessage ?? '原内容已删除，无法同步分享'
  if (!entity || entity.purged || entity.kind !== selection.entityKind) {
    return { ok: false, error: missingMessage, itemCount: 0, noteCount: emptyNotes }
  }

  if (entity.kind === 'note') {
    try {
      validateTextShareLength(entity.body)
      return { ok: true, content: entity.body, itemCount: 1, noteCount: emptyNotes }
    } catch (cause) {
      return { ok: false, error: cause instanceof Error ? cause.message : '内容超过 2MB 限制', itemCount: 1, noteCount: emptyNotes }
    }
  }

  const markdown = collectionToMarkdown(doc, entity.id, { includeNotes: selection.includeNotes })
  if (markdown.itemCount === 0) {
    return { ok: false, error: '当前收藏块没有可导出的有效卡片', itemCount: 0, noteCount: markdown.noteCount }
  }
  try {
    validateTextShareLength(markdown.content)
    return { ok: true, content: markdown.content, itemCount: markdown.itemCount, noteCount: markdown.noteCount }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : '内容超过 2MB 限制', itemCount: markdown.itemCount, noteCount: markdown.noteCount }
  }
}

export class ShareRemoteDeleteError extends Error {}

export type ShareRecordDependencies = {
  createRemote: (key: string, params: CreateTextShareParams, signal?: AbortSignal) => Promise<{ slug: string; shortUrl: string }>
  updateRemote: (key: string, params: UpdateTextShareParams, signal?: AbortSignal) => Promise<void>
  deleteRemote: (key: string, params: DeleteTextShareParams, signal?: AbortSignal) => Promise<void>
  dispatch: (action: Action) => Promise<boolean>
  createId: () => string
}

export type CreateShareRecordParams = {
  apiKey: string
  doc: Document
  target: ShareContentSelection
  title: string
  domain: string
  expireAt?: number | null
  customSlug?: string
  password?: string
}

export type UpdateShareRecordParams = {
  apiKey: string
  doc: Document
  share: ShareRecord
  title: string
  expireAt?: number | null
  missingMessage?: string
}

export function createShareRecordLifecycle({
  createRemote,
  updateRemote,
  deleteRemote,
  dispatch,
  createId,
}: ShareRecordDependencies) {
  function content(doc: Document, selection: ShareContentSelection): string {
    const result = readShareContent(doc, selection)
    if (!result.ok) throw new Error(result.error)
    return result.content
  }

  async function create(params: CreateShareRecordParams, signal?: AbortSignal): Promise<{ saved: boolean }> {
    const result = readShareContent(params.doc, params.target)
    if (!result.ok) throw new Error(result.error)
    const title = params.title.trim() || (params.target.entityKind === 'collection' ? '未命名收藏块' : '未命名笔记')
    const remote = await createRemote(params.apiKey, {
      title,
      content: result.content,
      domain: params.domain,
      expire_at: params.expireAt,
      custom_slug: params.customSlug,
      password: params.password,
    }, signal)
    const saved = await dispatch({
      type: 'add-share',
      id: createId(),
      entityKind: params.target.entityKind,
      entityId: params.target.entityId,
      domain: params.domain,
      slug: remote.slug,
      shortUrl: remote.shortUrl,
      title,
      expireAt: params.expireAt,
      hasPassword: !!params.password?.trim(),
      includeNotes: params.target.entityKind === 'collection' ? params.target.includeNotes : undefined,
    })
    return { saved }
  }

  async function sync(apiKey: string, doc: Document, share: ShareRecord, signal?: AbortSignal): Promise<void> {
    await updateRemote(apiKey, {
      domain: share.domain,
      slug: share.slug,
      title: share.title,
      content: content(doc, {
        entityKind: share.entityKind,
        entityId: share.entityId,
        includeNotes: share.includeNotes,
        missingMessage: `原${share.entityKind === 'collection' ? '收藏块' : '笔记'}已删除，无法同步`,
      }),
    }, signal)
  }

  async function update(params: UpdateShareRecordParams, signal?: AbortSignal): Promise<{ saved: boolean }> {
    const title = params.title.trim() || params.share.title
    await updateRemote(params.apiKey, {
      domain: params.share.domain,
      slug: params.share.slug,
      title,
      content: content(params.doc, {
        entityKind: params.share.entityKind,
        entityId: params.share.entityId,
        includeNotes: params.share.includeNotes,
        missingMessage: params.missingMessage,
      }),
    }, signal)
    const saved = await dispatch({
      type: 'update-share',
      id: params.share.id,
      title,
      expireAt: params.expireAt,
    })
    return { saved }
  }

  async function remove(apiKey: string, share: ShareRecord, forceLocalOnly = false, signal?: AbortSignal): Promise<{ saved: boolean }> {
    if (!forceLocalOnly && apiKey) {
      try {
        await deleteRemote(apiKey, { domain: share.domain, slug: share.slug }, signal)
      } catch (cause) {
        throw new ShareRemoteDeleteError(cause instanceof Error ? cause.message : '删除失败', { cause })
      }
    }
    const saved = await dispatch({ type: 'delete-share', id: share.id })
    return { saved }
  }

  return { create, sync, update, remove }
}

