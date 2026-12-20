import { memo, useRef, useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import GithubSlugger from 'github-slugger'
import type { Root, Element, ElementContent } from 'hast'
import { api, reportError, setPreview } from '../desktop/client'
import type { Preview } from '../desktop/types'
import { ZoomImage } from './ImagePreview'
import './documents.css'

function headingText(node: ElementContent): string {
  if (node.type === 'text') return node.value
  return node.type === 'element' ? node.children.map(headingText).join('') : ''
}

const alerts = { NOTE: 'Примечание', TIP: 'Совет', IMPORTANT: 'Важно', WARNING: 'Предупреждение', CAUTION: 'Осторожно' }

function formatQuote(node: Element) {
  const paragraph = node.children.find(item => item.type === 'element')
  if (paragraph?.tagName !== 'p') return
  const first = paragraph.children[0]
  if (first?.type !== 'text') return
  const marker = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i.exec(first.value)
  if (!marker) return
  const kind = marker[1].toUpperCase() as keyof typeof alerts
  first.value = first.value.slice(marker[0].length)
  node.properties.className = ['md-alert', 'md-' + kind.toLowerCase()]
  node.children.unshift({ type: 'element', tagName: 'strong', properties: {}, children: [{ type: 'text', value: alerts[kind] }] })
}

// Keep fragments local to the article. The window hash belongs to Workspace.
function documentSections() {
  return (tree: Root) => {
    const slugger = new GithubSlugger()
    function visit(node: Root | Element) {
      for (const child of node.children) {
        if (child.type !== 'element') continue
        if (/^h[1-6]$/.test(child.tagName)) child.properties.dataSection = slugger.slug(headingText(child))
        if (child.tagName === 'blockquote') formatQuote(child)
        visit(child)
      }
    }
    visit(tree)
  }
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null)
  const [message, setMessage] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(ref.current?.textContent || ''); setMessage('Скопировано') }
    catch { setMessage('Ошибка копирования') }
  }
  return <div className="md-code"><button type="button" aria-label="Копировать код" onClick={copy} onMouseLeave={() => setMessage('')} onBlur={() => setMessage('')} title="Копировать код">
    {message || <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true"><rect x="5.5" y="5.5" width="9" height="9" rx="1.5"/><path d="M3.5 10.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5"/></svg>}
  </button><pre ref={ref}>{children}</pre></div>
}

function decode(value: string) {
  try { return decodeURIComponent(value) } catch { return value }
}

export const MarkdownView = memo(function MarkdownView({ text, baseUrl, path }: { text: string; baseUrl?: string; path?: string }) {
  const base = baseUrl && new URL(baseUrl, location.href)
  function resolve(value?: string) {
    if (!value) return
    try {
      const url = new URL(value, base || undefined)
      if (['http:', 'https:', 'mailto:'].includes(url.protocol)) return url.href
    } catch { /* Missing base for a single file or malformed destination. */ }
  }
  return <article className="mak-markdown"><Markdown remarkPlugins={[remarkGfm]} rehypePlugins={text.length > 256_000 ? [documentSections] : [documentSections, rehypeHighlight]} components={{
    pre: CodeBlock,
    a: ({ href, children, title }) => {
      if (href?.startsWith('#')) return <a href={href} title={title} onClick={event => {
        event.preventDefault()
        const article = event.currentTarget.closest('article')
        const id = decode(href.slice(1))
        const section = article?.querySelector('[data-section="' + CSS.escape(id) + '"], [id="' + CSS.escape(id) + '"]')
        section?.scrollIntoView({ block: 'start' })
      }}>{children}</a>
      const url = resolve(href)
      if (!url) return <>{children}</>
      if (path && href && !/^[\\/]|^[a-z][\w+.-]*:/i.test(href) && /\.md$/i.test(new URL(url).pathname)) {
        const relative = decode(href.split(/[?#]/)[0])
        const target = path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1) + relative
        return <a href={url} title={title} onClick={event => {
          event.preventDefault()
          api<Preview>('/preview?path=' + encodeURIComponent(target)).then(setPreview).catch(reportError)
        }}>{children}</a>
      }
      return <a href={url} title={title} target="_blank" rel="noreferrer">{children}</a>
    },
    img: ({ src, alt }) => <ZoomImage src={typeof src === 'string' ? resolve(src) : undefined} alt={alt} />,
  }}>{text}</Markdown></article>
})
