import { scanMarkdownLines } from './markdown-scan'

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  colon: ':',
  sol: '/',
  bsol: '\\',
  period: '.',
  comma: ',',
  semi: ';',
  num: '#',
  quest: '?',
  excl: '!',
  equals: '=',
  plus: '+',
  hyphen: '-',
  lowbar: '_',
  percnt: '%',
  commat: '@',
  dollar: '$',
  ast: '*',
  lpar: '(',
  rpar: ')',
  lsqb: '[',
  rsqb: ']',
  lcub: '{',
  rcub: '}',
  verbar: '|',
  tilde: '~',
}

export function normalizeImageUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    url.hash = ''
    return url.href
  } catch { return null }
}

function decodeHtmlAttribute(value: string) {
  return value.replace(/&(?:#x([\da-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z\d]+));/g, (entity, hex, dec, named) => {
    if (hex || dec) {
      const code = Number.parseInt(hex ?? dec, hex ? 16 : 10)
      if (Number.isInteger(code) && code > 0 && code <= 0x10ffff) return String.fromCodePoint(code)
      return entity
    }
    if (named && Object.hasOwn(HTML_ENTITIES, named)) return HTML_ENTITIES[named]
    return entity
  })
}

export function htmlImageUrls(html: string) {
  const result: string[] = []
  // Match complete quoted attributes so data-src and text inside another
  // attribute cannot masquerade as an image source. Never execute HTML.
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi
  for (const tag of html.matchAll(tags)) {
    if (tag[2] === undefined) continue
    const attributes = /([^\s=/'"<>`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    for (const attribute of tag[2].matchAll(attributes)) {
      if (attribute[1].toLowerCase() !== 'src') continue
      result.push(decodeHtmlAttribute(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''))
      break
    }
  }
  return result
}

function stripInlineCode(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] === '\\' && i + 1 < text.length) {
      out += text.slice(i, i + 2)
      i += 2
      continue
    }
    if (text[i] === '`') {
      let ticks = 0
      while (i + ticks < text.length && text[i + ticks] === '`') ticks++
      const close = text.indexOf('`'.repeat(ticks), i + ticks)
      if (close !== -1 && (close === i + ticks || text[close + ticks] !== '`')) {
        i = close + ticks
        continue
      }
      out += '`'.repeat(ticks)
      i += ticks
      continue
    }
    out += text[i++]
  }
  return out
}

export function imageReferences(markdown: string): Set<string> {
  const lines = scanMarkdownLines(markdown)
  const definitions = new Map<string, string>()
  const identifier = (value: string) => value.replace(/\s+/g, ' ').trim().toUpperCase()
  const nonDefLines: string[] = []

  for (const line of lines) {
    const def = /^[ ]{0,3}\[([^\]]+)\]:[ \t]*(?:<([^>\r\n]+)>|([^\s\r\n]+))(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/.exec(line)
    if (def) {
      const key = identifier(def[1])
      if (!definitions.has(key)) definitions.set(key, def[2] ?? def[3])
    } else {
      nonDefLines.push(line)
    }
  }

  const body = stripInlineCode(nonDefLines.join('\n'))
  const result = new Set<string>()
  const add = (value: string | undefined) => {
    const normalized = value === undefined ? null : normalizeImageUrl(value)
    if (normalized) result.add(normalized)
  }

  const inlineImage = /!\[(?:\\.|[^\]])*?\]\(\s*(?:<([^>\r\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
  for (const match of body.matchAll(inlineImage)) add(match[1] ?? match[2])

  const refImage = /!\[((?:\\.|[^\]])*?)\](?:\[([^\]]*)\])?(?!\()/g
  for (const match of body.matchAll(refImage)) {
    const id = match[2] !== undefined && match[2] !== '' ? match[2] : match[1]
    add(definitions.get(identifier(id)))
  }

  htmlImageUrls(body).forEach(add)
  return result
}

export function removedImageUrls(before: Iterable<string>, after: Iterable<string>): string[] {
  const remaining = new Set(after)
  return [...new Set(before)].filter(url => !remaining.has(url))
}

export function removedImageReferences(before: string, after: string): string[] {
  return removedImageUrls(imageReferences(before), imageReferences(after))
}
