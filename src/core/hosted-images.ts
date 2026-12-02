import { sha256 } from '@noble/hashes/sha2.js'
import { imageReferences, normalizeImageUrl, removedImageUrls } from './image-references'
import type { Document, Entity, Note } from './model'
import type { StoredWorkspace } from './local-workspace'

export type ImageCleanup = { sourceId: string; url: string; credential: string; notBefore: number; revision: string }
export type LocalImageDocument = { urls: string[] }
export type ImageOwner = { sourceId: string; credential: string; hash?: string; revision: string }

export function imageCredential(key: string): string {
  return Array.from(sha256(new TextEncoder().encode(key.trim())), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function sourceImageKey(root: StoredWorkspace, sourceId: string): string {
  const profile = root.sources[sourceId]?.doc.entities.profile
  return profile?.kind === 'profile' ? profile.seeApiKey?.trim() ?? '' : ''
}

function noteImageUrls(note: Note): string[] {
  return note.imageUrls ?? [...imageReferences(note.body)]
}

function noteHasImage(note: Entity | undefined, url: string): boolean {
  if (note?.kind !== 'note' || note.purged) return false
  return note.imageUrls ? note.imageUrls.includes(url) : imageReferences(note.body).has(url)
}

function sameUrls(a?: string[], b?: string[]): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((value, index) => value === b[index])
}

function queueRemovedImageUrls(root: StoredWorkspace, sourceId: string, beforeUrls: Iterable<string>, afterUrls: Iterable<string>) {
  const urls = removedImageUrls(beforeUrls, afterUrls)
  if (!urls.length) return
  const key = sourceImageKey(root, sourceId)
  root.imageCleanup ??= []
  for (const url of urls) {
    const owner = root.imageOwners?.[url]
    const ownerId = owner?.sourceId ?? sourceId
    const credential = owner?.credential ?? (key ? imageCredential(key) : '')
    const existing = root.imageCleanup.find(job => job.sourceId === ownerId && job.url === url)
    if (existing) { existing.notBefore = Date.now() + 30_000; existing.revision = crypto.randomUUID() }
    else root.imageCleanup.push({ sourceId: ownerId, url, credential, notBefore: Date.now() + 30_000, revision: crypto.randomUUID() })
  }
}

export function queueRemovedImages(root: StoredWorkspace, sourceId: string, before: string, after: string) {
  queueRemovedImageUrls(root, sourceId, imageReferences(before), imageReferences(after))
}

// Recycle-bin notes retain their references until they are permanently purged.
export function queueDocumentImageChanges(root: StoredWorkspace, sourceId: string, before: Document, after: Document) {
  for (const note of Object.values(before.entities)) {
    if (note.kind !== 'note' || note.purged) continue
    const next = after.entities[note.id]
    if (next?.kind === 'note' && !next.purged && next.body === note.body && sameUrls(note.imageUrls, next.imageUrls)) continue
    const afterUrls = next?.kind === 'note' && !next.purged ? noteImageUrls(next) : []
    queueRemovedImageUrls(root, sourceId, noteImageUrls(note), afterUrls)
  }
}

export function imageIsReferenced(root: StoredWorkspace, url: string): boolean {
  for (const source of Object.values(root.sources)) {
    const notes = [...Object.values(source.doc.entities), ...source.conflicts.flatMap(conflict => [conflict.local, conflict.remote])]
    if (notes.some(note => noteHasImage(note ?? undefined, url))) return true
  }
  return Object.values(root.imageDocuments ?? {}).some(document => document.urls.includes(url))
}

function normalizeUrlList(urls: string[]): string[] {
  return [...new Set(urls.map(normalizeImageUrl).filter((value): value is string => value !== null))]
}

export function updateLocalImageDocument(
  root: StoredWorkspace,
  id: string,
  body: string,
  previous?: string,
  sourceId = root.active,
  urls?: string[],
  previousUrls?: string[],
) {
  root.imageDocuments ??= {}
  const nextUrls = urls ? normalizeUrlList(urls) : [...imageReferences(body)]
  root.imageDocuments[id] = { urls: nextUrls }
  if (previous !== undefined && sourceId && root.sources[sourceId]) {
    const beforeUrls = previousUrls ? normalizeUrlList(previousUrls) : imageReferences(previous)
    queueRemovedImageUrls(root, sourceId, beforeUrls, nextUrls)
  }
}
