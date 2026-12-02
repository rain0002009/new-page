function stripFrontmatter(lines: string[]): number {
  const first = lines[0]?.trimEnd()
  if (first !== '---' && first !== '+++') return 0
  const close = first === '---' ? new Set(['---', '...']) : new Set(['+++'])
  for (let i = 1; i < lines.length; i++) {
    if (close.has(lines[i].trimEnd())) return i + 1
  }
  return 0
}

/** Return non-frontmatter, non-code-block lines with blank boundaries preserved. */
export function scanMarkdownLines(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/)
  let i = stripFrontmatter(lines)
  const kept: string[] = []
  let fence: { char: string; length: number } | null = null
  let allowIndentedCode = true
  let inIndentedCode = false
  const pushBlank = () => {
    if (kept.length && kept[kept.length - 1] !== '') kept.push('')
  }

  for (; i < lines.length; i++) {
    const line = lines[i]
    if (fence) {
      if (new RegExp(`^[ ]{0,3}${fence.char}{${fence.length},}[ \\t]*$`).test(line)) {
        fence = null
        allowIndentedCode = true
      }
      continue
    }
    const open = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line)
    if (open && (open[1][0] === '~' || !line.slice(open[0].length).includes('`'))) {
      pushBlank()
      fence = { char: open[1][0], length: open[1].length }
      inIndentedCode = false
      allowIndentedCode = false
      continue
    }
    if (/^[ \t]*$/.test(line)) {
      allowIndentedCode = true
      inIndentedCode = false
      pushBlank()
      continue
    }
    if ((allowIndentedCode || inIndentedCode) && /^(?: {4}|\t)/.test(line)) {
      pushBlank()
      inIndentedCode = true
      continue
    }
    inIndentedCode = false
    allowIndentedCode = false
    kept.push(line)
  }
  return kept
}
