export const READING_LIST_SYNC_ENABLED_KEY = 'readingListSyncEnabled'
export const READING_LIST_BASELINE_KEY = 'readingListBaselineUrls'

export type LocalPreferenceStorage = {
  get: (keys: string | string[]) => Promise<Record<string, unknown>>
  set: (items: Record<string, unknown>) => Promise<void>
}

function defaultStorage(): LocalPreferenceStorage {
  return chrome.storage.local
}

/** Reads whether browser Reading List linkage is enabled on this device (defaults to true). */
export async function readReadingListSyncEnabled(storage: LocalPreferenceStorage = defaultStorage()): Promise<boolean> {
  const stored = await storage.get(READING_LIST_SYNC_ENABLED_KEY)
  return stored[READING_LIST_SYNC_ENABLED_KEY] !== false
}

/** Persists the local browser Reading List linkage preference. */
export async function saveReadingListSyncEnabled(enabled: boolean, storage: LocalPreferenceStorage = defaultStorage()): Promise<void> {
  await storage.set({ [READING_LIST_SYNC_ENABLED_KEY]: enabled })
}
