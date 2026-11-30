import { expect, test } from 'vitest'
import { apply, createDocument, type Action, type Collection, type ShareRecord } from '../../src/core/model'
import { createShareRecordLifecycle, readShareContent, ShareRemoteDeleteError } from '../../src/core/share-record-lifecycle'

function fixture() {
  const initial = createDocument('测试')
  const collection = Object.values(initial.entities).find((entity): entity is Collection => entity.kind === 'collection')!
  const noteId = 'note-1'
  const doc = apply(initial, { type: 'add-note', parentId: collection.id, id: noteId })
  doc.entities[noteId].title = '分享笔记'
  if (doc.entities[noteId].kind === 'note') doc.entities[noteId].body = '# 正文'
  return { doc, collectionId: collection.id, noteId }
}

function share(): ShareRecord {
  return {
    id: 'share-1',
    kind: 'share',
    title: '分享标题',
    parentId: null,
    position: 1,
    updatedAt: 0,
    deletedAt: null,
    deletedBy: null,
    purged: false,
    entityKind: 'note',
    entityId: 'note-1',
    domain: 's.ee',
    slug: 'slug',
    shortUrl: 'https://s.ee/slug',
    expireAt: null,
    hasPassword: false,
    includeNotes: undefined,
  }
}

test('Share Record 生命周期统一提取内容并保存远程创建结果', async () => {
  const { doc, noteId } = fixture()
  const actions: Action[] = []
  const lifecycle = createShareRecordLifecycle({
    createRemote: async (_key, params) => {
      expect(params.content).toBe('# 正文')
      return { slug: 'new-slug', shortUrl: 'https://s.ee/new-slug' }
    },
    updateRemote: async () => {},
    deleteRemote: async () => {},
    dispatch: async action => { actions.push(action); return true },
    createId: () => 'share-2',
  })

  const result = await lifecycle.create({
    apiKey: 'key',
    doc,
    target: { entityKind: 'note', entityId: noteId },
    title: '标题',
    domain: 's.ee',
  })

  expect(result).toEqual({ saved: true })
  expect(actions).toEqual([{
    type: 'add-share',
    id: 'share-2',
    entityKind: 'note',
    entityId: noteId,
    domain: 's.ee',
    slug: 'new-slug',
    shortUrl: 'https://s.ee/new-slug',
    title: '标题',
    expireAt: undefined,
    hasPassword: false,
    includeNotes: undefined,
  }])
})

test('Share Record 生命周期先更新远程再保存本地变更', async () => {
  const { doc } = fixture()
  const calls: string[] = []
  const lifecycle = createShareRecordLifecycle({
    createRemote: async () => { throw new Error('unused') },
    updateRemote: async (_key, params) => { calls.push(`remote:${params.content}`) },
    deleteRemote: async () => {},
    dispatch: async action => { calls.push(`local:${action.type}`); return true },
    createId: () => 'unused',
  })

  await lifecycle.update({ apiKey: 'key', doc, share: share(), title: '新标题', expireAt: 123 })

  expect(calls).toEqual(['remote:# 正文', 'local:update-share'])
})

test('Share Record 删除先下线远程，失败时不删除本地记录', async () => {
  let dispatched = false
  const lifecycle = createShareRecordLifecycle({
    createRemote: async () => { throw new Error('unused') },
    updateRemote: async () => {},
    deleteRemote: async () => { throw new Error('remote failed') },
    dispatch: async () => { dispatched = true; return true },
    createId: () => 'unused',
  })

  await expect(lifecycle.remove('key', share())).rejects.toBeInstanceOf(ShareRemoteDeleteError)
  expect(dispatched).toBe(false)
})

test('Share Record 内容读取保留收藏块笔记计数', () => {
  const { doc, collectionId } = fixture()
  const result = readShareContent(doc, { entityKind: 'collection', entityId: collectionId, includeNotes: true })

  expect(result.ok).toBe(false)
  if (!result.ok) {
    expect(result.itemCount).toBe(0)
    expect(result.noteCount).toEqual({ shared: 0, unshared: 1 })
  }
})
