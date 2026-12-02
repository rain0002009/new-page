import { scanMarkdownLines } from './markdown-scan'

export { documentUrl, isMarkdownUrl, readerUrl } from './document-address'

export function downloadMarkdown(title: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/markdown;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url; anchor.download = (title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || '新笔记').replace(/\.(md|markdown)$/i, '') + '.md'
  anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function stripInlineMarkdown(value: string): string {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__|~~|\*|_)/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!>~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function markdownDescription(body: string): string {
  const lines = scanMarkdownLines(body)
  let inComment = false
  const paragraph: string[] = []
  const flush = () => stripInlineMarkdown(paragraph.join(' '))

  for (const raw of lines) {
    if (inComment) {
      if (raw.includes('-->')) inComment = false
      continue
    }
    if (raw === '') {
      if (paragraph.length) return flush()
      continue
    }
    if (/^[ ]{0,3}<!--/.test(raw)) {
      if (!raw.includes('-->')) inComment = true
      continue
    }
    if (/^[ ]{0,3}(?:[-*_][ \t]*){3,}$/.test(raw)) continue
    if (/^[ ]{0,3}\[[^\]]+\]:[ \t]*\S/.test(raw)) continue
    if (/^[ ]{0,3}<[a-zA-Z!/]/.test(raw) && !paragraph.length) continue

    const heading = /^[ ]{0,3}#{1,6}(?:[ \t]+(.*?))?[ \t]*#*$/.exec(raw)
    if (heading) {
      if (paragraph.length) return flush()
      const text = stripInlineMarkdown(heading[1] ?? '')
      if (text) return text
      continue
    }

    const lineText = raw.trim().replace(/^(?:>[ \t]?)+/, '').replace(/^(?:[-*+]|\d+[.)])[ \t]+/, '')
    paragraph.push(lineText)
  }
  return paragraph.length ? flush() : ''
}

export function markdownOutline(body: string): { title: string; depth: number }[] {
  const result: { title: string; depth: number }[] = []
  for (const line of scanMarkdownLines(body)) {
    const heading = /^[ ]{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*$/.exec(line)
    if (heading) {
      result.push({ title: stripInlineMarkdown(heading[2] ?? ''), depth: heading[1].length })
    }
  }
  return result
}
