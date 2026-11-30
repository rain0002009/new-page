import { expect, test } from 'vitest'
import { createOpenTabWorkflow } from '../../src/newtab/open-tab-workflow'
import type { OpenTab } from '../../src/newtab/tab-manager'

function tab(tabId: number, url = `https://example.test/${tabId}`): OpenTab {
  return {
    tabId,
    windowId: 10,
    pinned: false,
    index: tabId - 1,
    groupId: -1,
    title: `标签 ${tabId}`,
    url,
    icon: '',
  }
}

test('打开的标签页工作流保存后关闭未变化页面', async () => {
  const pending = new Map<number, OpenTab>()
  const current = new Map([[1, { windowId: 10, url: 'https://example.test/1' }], [2, { windowId: 10, url: 'https://example.test/2' }]])
  const removed: number[] = []
  let saved = false
  const workflow = createOpenTabWorkflow({
    get: async tabId => current.get(tabId) ?? null,
    remove: async tabId => { removed.push(tabId); current.delete(tabId) },
  })

  const result = await workflow.collectAndCloseTabs([tab(1), tab(2)], pending, async () => { saved = true; return true }, () => {})

  expect(saved).toBe(true)
  expect(result).toEqual({ saved: true, failed: [] })
  expect(removed).toEqual([1, 2])
  expect(pending.size).toBe(0)
})

test('打开的标签页工作流保留变化页面并继续关闭其余页面', async () => {
  const pending = new Map<number, OpenTab>()
  const notices: string[] = []
  const workflow = createOpenTabWorkflow({
    get: async tabId => tabId === 1 ? { windowId: 10, url: 'https://changed.test' } : { windowId: 10, url: 'https://example.test/2' },
    remove: async () => {},
  })

  const result = await workflow.collectAndCloseTabs([tab(1), tab(2)], pending, async () => true, message => notices.push(message))

  expect(result).toEqual({ saved: true, failed: [] })
  expect(notices).toHaveLength(1)
  expect(pending.has(2)).toBe(false)
})

test('打开的标签页工作流保存失败时不关闭页面', async () => {
  const pending = new Map<number, OpenTab>()
  let removed = false
  const workflow = createOpenTabWorkflow({
    get: async () => ({ windowId: 10, url: 'https://example.test/1' }),
    remove: async () => { removed = true },
  })

  const result = await workflow.collectAndCloseTabs([tab(1)], pending, async () => false, () => {})

  expect(result).toEqual({ saved: false })
  expect(removed).toBe(false)
  expect(pending.size).toBe(0)
})

test('打开的标签页工作流保留关闭失败页面供重试', async () => {
  const source = tab(1)
  const pending = new Map<number, OpenTab>()
  const workflow = createOpenTabWorkflow({
    get: async () => ({ windowId: 10, url: source.url }),
    remove: async () => { throw new Error('close failed') },
  })

  const result = await workflow.collectAndCloseTabs([source], pending, async () => true, () => {})

  expect(result).toEqual({ saved: true, failed: ['1'] })
  expect(pending.get(1)).toEqual(source)
})
