import { useEffect, useRef, type RefObject } from 'react'
import { Crepe, type CrepeConfig } from '@milkdown/crepe'
import { t } from '@/lib/i18n'
import '@milkdown/crepe/theme/common/style.css'
import './markdown-editor.css'

type MarkdownEditorProps = {
  /** Initial Markdown; later changes of this prop are ignored. */
  defaultValue: string
  onChange: (markdown: string) => void
  /** Uploads a pasted, dropped or picked image and resolves to its URL. */
  onUploadImage: (file: File) => Promise<string>
  /**
   * Set while the editor is mounted. The editor reports changes a moment
   * after typing; calling this reports them right away.
   */
  flushRef: RefObject<(() => void) | null>
}

/**
 * Shown for a picture on another website, which the browser does not load (see
 * lib/foreignImages.ts): a quiet frame instead of the broken image symbol.
 */
const NOT_LOADED =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64" fill="none" stroke="#85877f"><rect x=".5" y=".5" width="95" height="63" rx="8"/><path d="m30 44 11-12 8 8 5-5 12 9"/><circle cx="58" cy="24" r="3"/></svg>',
  )

/** Texts of the editor in the language of the device, and how it handles pictures. */
function featureConfigs(onUpload: (file: File) => Promise<string>): CrepeConfig['featureConfigs'] {
  const text = t.editor
  const heading = (level: number) => ({ label: text.heading(level) })
  return {
    [Crepe.Feature.ImageBlock]: {
      onUpload,
      proxyDomURL: (url) =>
        URL.canParse(url) && new URL(url).origin !== location.origin && /^https?:/i.test(url) ? NOT_LOADED : url,
      inlineUploadButton: text.uploadImage,
      inlineUploadPlaceholderText: text.pasteLink,
      blockUploadButton: text.uploadImage,
      blockUploadPlaceholderText: text.pasteLink,
      blockConfirmButton: text.confirm,
      blockCaptionPlaceholderText: text.caption,
    },
    [Crepe.Feature.Placeholder]: { text: t.notes.placeholder, mode: 'doc' },
    [Crepe.Feature.BlockEdit]: {
      textGroup: {
        label: text.text,
        text: { label: text.paragraph },
        h1: heading(1),
        h2: heading(2),
        h3: heading(3),
        h4: heading(4),
        h5: heading(5),
        h6: heading(6),
        quote: { label: text.quote },
        divider: { label: text.divider },
      },
      listGroup: {
        label: text.list,
        bulletList: { label: text.bullets },
        orderedList: { label: text.numbers },
        taskList: { label: text.tasks },
      },
      advancedGroup: {
        label: text.advanced,
        image: { label: text.image },
        codeBlock: { label: text.code },
        table: { label: text.table },
        math: { label: text.math },
      },
    },
    [Crepe.Feature.LinkTooltip]: { inputPlaceholder: text.link },
    [Crepe.Feature.CodeMirror]: {
      searchPlaceholder: text.searchLanguage,
      noResultText: text.noResult,
      previewLabel: text.preview,
      copyText: text.copy,
    },
  }
}

/**
 * Live Markdown editor (Milkdown Crepe): formatting renders while typing,
 * "/" opens the block menu, images can be pasted or dropped.
 * Loaded lazily — Crepe is large and only needed while writing notes.
 */
export default function MarkdownEditor({ defaultValue, onChange, onUploadImage, flushRef }: MarkdownEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const onChangeRef = useRef(onChange)
  const onUploadRef = useRef(onUploadImage)
  const initialValue = useRef(defaultValue)
  useEffect(() => {
    onChangeRef.current = onChange
    onUploadRef.current = onUploadImage
  })

  useEffect(() => {
    // Own mount node per instance: StrictMode mounts twice and the first
    // instance is torn down asynchronously
    const mount = document.createElement('div')
    rootRef.current?.appendChild(mount)

    const crepe = new Crepe({
      root: mount,
      defaultValue: initialValue.current,
      featureConfigs: featureConfigs((file) => onUploadRef.current(file)),
    })
    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown, previous) => {
        if (markdown !== previous) onChangeRef.current(markdown)
      })
      flushRef.current = () => listener.flush()
    })
    const ready = crepe.create()
    void ready.then(() => mount.querySelector('.ProseMirror')?.setAttribute('aria-label', t.notes.editor))

    return () => {
      flushRef.current = null
      void ready.then(() => crepe.destroy()).finally(() => mount.remove())
    }
  }, [flushRef])

  return <div ref={rootRef} className="scio-editor" />
}
