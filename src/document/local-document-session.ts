import type { LocalFile, LocalImageCleanup } from './local-files'

export type PersistDraft = (file: LocalFile, id: string, acknowledged?: LocalImageCleanup[]) => Promise<string>

export function createDraftPersistence(remember: PersistDraft): PersistDraft {
  let queue = Promise.resolve()
  return (file, id, acknowledged = []) => {
    const task = queue.catch(() => undefined).then(() => remember(file, id, acknowledged))
    queue = task.then(() => undefined, () => undefined)
    return task
  }
}

export type LocalImageDocumentUpdate = {
  id: string
  aliases?: string[]
  body: string
  previous?: string
  urls?: string[]
  previousUrls?: string[]
  sourceId?: string
}

export type LocalImageOutboxDependencies = {
  notify: (update: LocalImageDocumentUpdate) => Promise<void>
  persist: PersistDraft
  getCurrent: () => LocalFile | undefined
  onSettled?: (file: LocalFile) => void
  onRetry?: (file: LocalFile, error: Error) => void
}

export function createLocalImageOutbox({
  notify,
  persist,
  getCurrent,
  onSettled,
  onRetry,
}: LocalImageOutboxDependencies) {
  return async function flush(value: LocalFile, id: string): Promise<boolean> {
    try {
      for (const entry of [...(value.pendingImageCleanup ?? [])]) {
        await notify({
          id,
          aliases: value.imageAliasIds,
          previous: entry.before,
          body: entry.after,
          previousUrls: entry.beforeUrls,
          urls: entry.afterUrls,
          sourceId: entry.sourceId,
        })
        const selected = getCurrent()
        const latest = selected && selected.handle === value.handle ? selected : value
        await persist(latest, id, [entry])
        value.pendingImageCleanup = latest.pendingImageCleanup
      }
      await notify({
        id,
        aliases: value.imageAliasIds,
        body: value.baseline,
        urls: value.baselineImageUrls,
        sourceId: value.imageSourceId,
      })
      onSettled?.(value)
      return true
    } catch (cause) {
      onRetry?.(value, cause instanceof Error ? cause : new Error('扩展后台暂时不可用'))
      return false
    }
  }
}
