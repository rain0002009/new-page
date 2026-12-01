import { handle, resume, startReadingListSync } from './core/workspace'
import type { Request } from './core/protocol'
import { startMarkdownNavigation } from './core/markdown-navigation'

void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
void chrome.alarms.create('new-page-sync', { periodInMinutes: 1 })
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'new-page-sync') void resume() })
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('')) || message?.type === 'changed') return false
  void handle(message as Request, sender.tab?.id).then(respond, error => respond({ ok: false, error: error instanceof Error ? error.message : '操作失败，请重试' }))
  return true
})
void resume()
startMarkdownNavigation()
startReadingListSync()
