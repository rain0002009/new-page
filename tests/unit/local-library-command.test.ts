import { expect, test } from 'vitest'
import { createLocalLibraryCommand } from '../../src/core/local-library-command'
import type { Snapshot } from '../../src/core/protocol'

const snapshot: Snapshot = {
  sourceId: 'local',
  document: null,
  connection: null,
  status: 'local',
  error: '',
  lastSync: null,
  conflicts: [],
}

test('本地收藏库命令接收变更后的快照', async () => {
  let received: Snapshot | null = null
  const command = createLocalLibraryCommand({
    sourceId: () => 'local',
    sendAction: async (sourceId, action) => {
      expect(sourceId).toBe('local')
      expect(action.type).toBe('empty-trash')
      return { snapshot }
    },
    receiveSnapshot: value => { received = value },
    reportError: () => { throw new Error('不应报告错误') },
  })

  await expect(command({ type: 'empty-trash' })).resolves.toBe(true)
  expect(received).toBe(snapshot)
})

test('本地收藏库命令统一报告传输失败', async () => {
  let message = ''
  const command = createLocalLibraryCommand({
    sourceId: () => 'local',
    sendAction: async () => { throw new Error('后台不可用') },
    receiveSnapshot: () => { throw new Error('不应接收快照') },
    reportError: value => { message = value },
  })

  await expect(command({ type: 'empty-trash' })).resolves.toBe(false)
  expect(message).toBe('后台不可用')
})

test('本地收藏库命令在来源未加载时停止操作', async () => {
  let message = ''
  let called = false
  const command = createLocalLibraryCommand({
    sourceId: () => null,
    sendAction: async () => { called = true; return {} },
    receiveSnapshot: () => { throw new Error('不应接收快照') },
    reportError: value => { message = value },
  })

  await expect(command({ type: 'empty-trash' })).resolves.toBe(false)
  expect(called).toBe(false)
  expect(message).toBe('收藏库尚未加载')
})
