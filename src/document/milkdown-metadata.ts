import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { htmlImageUrls, normalizeImageUrl } from '../core/image-references'

export type MarkdownHeading = { title: string; depth: number }
export type MarkdownDocumentMeta = {
  description: string
  imageUrls: string[]
  outline: MarkdownHeading[]
}

function plainText(node: ProseNode): string {
  let out = ''
  node.descendants(child => {
    if (child.isText) out += child.text ?? ''
    else if (child.type.name === 'hardbreak') out += ' '
  })
  return out
}

/** Extract summary description, normalized hosted image URLs, and outline from Milkdown's ProseMirror doc. */
export function extractMilkdownMetadata(doc: ProseNode): MarkdownDocumentMeta {
  let description = ''
  const images = new Set<string>()
  const outline: MarkdownHeading[] = []

  const addImage = (raw: string) => {
    const normalized = normalizeImageUrl(raw)
    if (normalized) images.add(normalized)
  }

  doc.descendants(node => {
    const name = node.type.name
    if (name === 'heading') {
      const title = plainText(node)
      const depth = Math.max(1, Math.min(6, Number(node.attrs.level) || 1))
      outline.push({ title, depth })
      if (!description) {
        const clean = title.replace(/\s+/g, ' ').trim()
        if (clean) description = clean
      }
      return false
    }
    if (name === 'paragraph') {
      if (!description) {
        const clean = plainText(node).replace(/\s+/g, ' ').trim()
        if (clean) description = clean
      }
      // Continue descending so inline image / html children are collected.
      return true
    }
    if (name === 'image' || name === 'image-block') {
      addImage(String(node.attrs.src ?? ''))
      return false
    }
    if (name === 'html') {
      htmlImageUrls(String(node.attrs.value ?? '')).forEach(addImage)
      return false
    }
    return true
  })

  return { description, imageUrls: [...images], outline }
}
