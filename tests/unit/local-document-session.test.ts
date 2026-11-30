import { expect, test } from 'vitest'
import { createDraftPersistence, createLocalImageOutbox } from '../../src/document/local-document-session'
import type { LocalFile, LocalImageCleanup } from '../../src/document/local-files'

function file(body: string): LocalFile {
  return {
    handle: { name: 'note.md' } as LocalFile['handle'],
    title: 'note',
    body,
    baseline: 'before',
    dirty: true,
    writable: true,
    imageAliasIds: ['alias-1'],
    imageSourceId: 'local',
    pendingImageCleanup: [{ sourceId: 'local', before: 'before', after: body }],
  }
}

test('本地文档草稿按顺序持久化', async () => {
  const calls: string[] = []
  const persist = createDraftPersistence(async value => {
    calls.push(`start:${value.body}`)
    await Promise.resolve()
    calls.push(`end:${value.body}`)
    return value.body
  })

  await Promise.all([persist(file('one'), '1'), persist(file('two'), '2')])
  expect(calls).toEqual(['start:one', 'end:one', 'start:two', 'end:two'])
})

test('本地图床 outbox 逐项确认并通知最终正文', async () => {
  const events: string[] = []
  const value = file('after')
  const flush = createLocalImageOutbox({
    notify: async update => { events.push(`${update.previous ?? 'final'}:${update.body}`) },
    persist: async (draft, _id, acknowledged) => {
      events.push(`ack:${acknowledged?.[0]?.after ?? 'final'}`)
      draft.pendingImageCleanup = []
      return 'record'
    },
    getCurrent: () => value,
    onSettled: () => events.push('settled'),
    onRetry: () => { throw new Error('不应重试') },
  })

  await expect(flush(value, 'record')).resolves.toBe(true)
  expect(events).toEqual(['before:after', 'ack:after', 'final:before', 'settled'])
})

test('本地图床 outbox 失败时保留队列并报告重试', async () => {
  const value = file('after')
  let retry = false
  const flush = createLocalImageOutbox({
    notify: async () => { throw new Error('offline') },
    persist: async () => 'record',
    getCurrent: () => value,
    onRetry: () => { retry = true },
  })

  await expect(flush(value, 'record')).resolves.toBe(false)
  expect(retry).toBe(true)
  expect(value.pendingImageCleanup).toHaveLength(1)
})
