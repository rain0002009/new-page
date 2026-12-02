import { useEffect, useRef, useState } from 'react'
import { Crepe } from '@milkdown/crepe'
import { editorViewCtx, serializerCtx } from '@milkdown/kit/core'
import { replaceAll, $prose } from '@milkdown/kit/utils'
import { Plugin } from '@milkdown/kit/prose/state'
import { uploadConfig } from '@milkdown/kit/plugin/upload'
import { CodeMirrorBlock } from '@milkdown/kit/component/code-block'
import { readSeeApiKey, uploadImage } from '../core/see'
import { storageKey } from '../core/local-workspace'
import { preserveStandardImages } from './image-markdown'
import { extractMilkdownMetadata, type MarkdownDocumentMeta } from './milkdown-metadata'

// Prevent code blocks from lazy-swapping placeholders and tearing down off-screen,
// which causes massive layout jumps when scrolling long documents.
const proto = CodeMirrorBlock.prototype as unknown as {
  renderPlaceholder: () => void
  initializeCodeMirror: () => void
  scheduleTeardown: () => void
  teardownCodeMirror: () => void
}
proto.renderPlaceholder = function (this: { initializeCodeMirror: () => void }) {
  this.initializeCodeMirror()
}
proto.scheduleTeardown = function () {}
proto.teardownCodeMirror = function () {}

export default function MarkdownEditor({ value, readonly, onChange, onMeta, onError, resource, documentId }: { value: string; readonly: boolean; onChange: (value: string, meta: MarkdownDocumentMeta) => void; onMeta?: (meta: MarkdownDocumentMeta) => void; onError: (message: string) => void; resource?: (url: string, image: boolean) => Promise<string>; documentId?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const instance = useRef<Crepe>()
  const replacing = useRef(false)
  const renderedDocument = useRef(documentId)
  const [uploadEnabled, setUploadEnabled] = useState<boolean | null>(null)
  const latest = useRef({ value, readonly, onChange, onMeta, onError, resource })
  latest.current = { value, readonly, onChange, onMeta, onError, resource }
  useEffect(() => {
    let disposed = false, revision = 0
    const refresh = async () => {
      const request = ++revision
      const enabled = await readSeeApiKey().then(key => Boolean(key)).catch(() => false)
      if (!disposed && request === revision) setUploadEnabled(enabled)
    }
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes[storageKey]) void refresh()
    }
    chrome.storage.onChanged.addListener(changed)
    void refresh()
    return () => { disposed = true; chrome.storage.onChanged.removeListener(changed) }
  }, [])
  useEffect(() => {
    if (uploadEnabled === null) return
    let cancelled = false
    const imageBlockEnabled = !readonly && uploadEnabled
    const uploads = new Set<AbortController>()
    const resolve = async (url: string, image: boolean) => {
      const result = latest.current.resource ? await latest.current.resource(url, image) : url
      return /^(?:javascript|vbscript|data):/i.test(result) ? '' : result
    }
    const editor = new Crepe({
      root: host.current!, defaultValue: latest.current.value,
      features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.AI]: false, [Crepe.Feature.TopBar]: false, [Crepe.Feature.ImageBlock]: imageBlockEnabled },
      featureConfigs: { [Crepe.Feature.ImageBlock]: {
        onUpload: async file => {
          if (cancelled || latest.current.readonly || !uploadEnabled) return ''
          const controller = new AbortController()
          uploads.add(controller)
          try {
            latest.current.onError('')
            const url = await uploadImage(file, controller.signal)
            return cancelled || latest.current.readonly ? '' : url
          } catch (cause) {
            if (!cancelled) latest.current.onError(cause instanceof Error ? cause.message : '图片上传失败，请重试')
            throw cause
          } finally { uploads.delete(controller) }
        },
        proxyDomURL: url => resolve(url, true),
        inlineUploadButton: '上传图片', inlineUploadPlaceholderText: '或粘贴图片链接',
        blockUploadButton: '上传图片', blockUploadPlaceholderText: '或粘贴图片链接',
        blockConfirmButton: '确认', blockCaptionPlaceholderText: '添加图片说明',
      } },
    })
    instance.current = editor
    editor.setReadonly(latest.current.readonly)
    editor.editor.use(preserveStandardImages)
    // Milkdown leaves its paste/drop placeholder behind when the uploader rejects.
    editor.editor.config(ctx => ctx.update(uploadConfig.key, config => ({ ...config, uploader: async (...args) => {
      if (cancelled || latest.current.readonly || !uploadEnabled) return []
      try {
        const nodes = await config.uploader(...args)
        return cancelled || latest.current.readonly ? [] : nodes
      } catch { return [] }
    } })))
    editor.editor.use($prose(ctx => new Plugin({ props: {
      nodeViews: !imageBlockEnabled ? { image(node) {
        const dom = document.createElement('img'); dom.alt = String(node.attrs.alt ?? ''); dom.title = String(node.attrs.title ?? '')
        void resolve(String(node.attrs.src ?? ''), true).then(url => { if (!cancelled) dom.src = url }).catch(cause => latest.current.onError(cause.message))
        return { dom, ignoreMutation: () => true }
      } } : undefined,
      markViews: { link(mark) {
        const dom = document.createElement('a'); dom.title = String(mark.attrs.title ?? '')
        void resolve(String(mark.attrs.href ?? ''), false).then(url => { if (!cancelled) dom.href = url }).catch(cause => latest.current.onError(cause.message))
        return { dom, contentDOM: dom, ignoreMutation: () => true }
      } },
    }, view: () => ({ update(view, previous) {
      if (!cancelled && !replacing.current && !latest.current.readonly && !previous.doc.eq(view.state.doc)) {
        const meta = extractMilkdownMetadata(view.state.doc)
        latest.current.onMeta?.(meta)
        latest.current.onChange(ctx.get(serializerCtx)(view.state.doc), meta)
      }
    } }) })))
    void editor.create().then(() => {
      if (cancelled) { void editor.destroy(); return }
      const view = editor.editor.ctx.get(editorViewCtx)
      view.dom.setAttribute('role', 'textbox'); view.dom.setAttribute('aria-label', 'Markdown 正文'); view.dom.setAttribute('aria-multiline', 'true')
      editor.setReadonly(latest.current.readonly)
      if (editor.getMarkdown() !== latest.current.value) {
        replacing.current = true
        try { editor.editor.action(replaceAll(latest.current.value)) } finally { replacing.current = false }
      }
      latest.current.onMeta?.(extractMilkdownMetadata(editor.editor.ctx.get(editorViewCtx).state.doc))
    }).catch(error => latest.current.onError(`编辑器加载失败：${error instanceof Error ? error.message : String(error)}`))
    return () => { cancelled = true; uploads.forEach(controller => controller.abort()); instance.current = undefined; void editor.destroy().catch(() => {}) }
  }, [readonly, uploadEnabled])
  useEffect(() => {
    const editor = instance.current
    if (!editor || editor.editor.status !== 'Created') return
    // Identical Markdown in another file still needs fresh relative resource URLs.
    if (editor.getMarkdown() !== value || renderedDocument.current !== documentId) {
      replacing.current = true
      try {
        // Recreate resource views even when their Markdown matches the old file.
        // Both transactions finish before paint; the editor itself stays mounted.
        if (renderedDocument.current !== documentId) editor.editor.action(replaceAll(''))
        editor.editor.action(replaceAll(value)); renderedDocument.current = documentId
        latest.current.onMeta?.(extractMilkdownMetadata(editor.editor.ctx.get(editorViewCtx).state.doc))
      } finally { replacing.current = false }
    }
  }, [value, documentId])
  return <div ref={host} className="flex min-h-0 flex-1 flex-col [&>.milkdown]:flex [&>.milkdown]:flex-1 [&>.milkdown]:flex-col" />
}
