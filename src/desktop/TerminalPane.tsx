import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { api, onServiceEvent, openWebLink, pickFiles, reportError, sendEvent, uploadImage } from './client'
import { Icon } from './Icons'
import type { AgentId } from './types'
import { decorateTerminal, originalTheme, terminalTheme, terminalRoleColors, type TerminalAppearance } from './terminalAppearance'
import { useWorkspaceTheme } from '../lib/workspace-theme'
import { fileManager, isMac, isWindows, modKey, modLabel } from './platform'
import { sideKeys, sideThreadKeys, type SideKey } from './terminalKeys'
import { deferredClipboardWrite, terminalClipboardGate, terminalCopyWindow, type PendingCopy } from './terminalClipboard'
import { fileUrlPath, pathChecker, terminalPathIcons, terminalPathLinks, type PathKinds } from './terminalPaths'

export default function TerminalPane({ id, agent, fontSize, appearance, optionMeta, onAttachmentStatus, focused = true }: { id: string; agent: AgentId; fontSize: number; appearance: TerminalAppearance; optionMeta: boolean; onAttachmentStatus: (id: string, text: string) => void; focused?: boolean }) {
  const { resolved } = useWorkspaceTheme('chat')
  const host = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const [dragging, setDragging] = useState(false)
  const [footerKeys, setFooterKeys] = useState<SideKey[]>([])
  const statusTimer = useRef(0)
  const uploading = useRef(false)
  const choosing = useRef(false)
  const focusedRef = useRef(focused)
  useEffect(() => { focusedRef.current = focused }, [focused])
  async function pasteImages(files: File[]) {
    if (!files.length || uploading.current) return
    clearTimeout(statusTimer.current)
    uploading.current = true; setDragging(false); onAttachmentStatus(id, 'Saving image to inbox…')
    try {
      if (files.length > 12) throw new Error('Attach up to 12 images at a time.')
      const paths: string[] = []
      for (const file of files) paths.push((await uploadImage(file)).path)
      await api(`/sessions/${id}/attach`, { paths })
      onAttachmentStatus(id, `${paths.length === 1 ? 'Image' : `${paths.length} images`} saved in inbox · path inserted`)
      if (focusedRef.current) terminalRef.current?.focus()
    } catch (error) { onAttachmentStatus(id, 'Image was not attached'); reportError(error) }
    finally { uploading.current = false; clearTimeout(statusTimer.current); statusTimer.current = window.setTimeout(() => onAttachmentStatus(id, ''), 1600) }
  }
  async function attachPaths(paths: string[]) {
    if (!paths.length || uploading.current) return
    clearTimeout(statusTimer.current)
    uploading.current = true; setDragging(false)
    try {
      await api(`/sessions/${id}/attach`, { paths })
      onAttachmentStatus(id, `${paths.length === 1 ? 'Path' : `${paths.length} paths`} inserted`)
      if (focusedRef.current) terminalRef.current?.focus()
    } catch (error) { onAttachmentStatus(id, 'Paths were not inserted'); reportError(error) }
    finally { uploading.current = false; clearTimeout(statusTimer.current); statusTimer.current = window.setTimeout(() => onAttachmentStatus(id, ''), 1600) }
  }
  const pasteImagesRef = useRef(pasteImages), attachPathsRef = useRef(attachPaths)
  useEffect(() => { pasteImagesRef.current = pasteImages; attachPathsRef.current = attachPaths })
  useEffect(() => {
    const nativeDrop = (event: Event) => {
      const detail = (event as CustomEvent<{ phase: string; paths?: string[]; x?: number; y?: number }>).detail
      if (!detail) return
      if (detail.phase === 'leave') { setDragging(false); return }
      if (!Number.isFinite(detail.x) || !Number.isFinite(detail.y)) return
      const target = document.elementFromPoint(detail.x!, detail.y!)
      // Do not attach through History, the voice overlay or another control.
      const inside = !!target && !!area.current?.contains(target)
      setDragging(detail.phase !== 'drop' && inside)
      if (detail.phase === 'drop' && inside) void attachPathsRef.current(detail.paths || [])
    }
    const pick = async (event: Event) => {
      const targetId = (event as CustomEvent<{ id?: string }>).detail?.id
      if (targetId ? targetId !== id : !focusedRef.current) return
      if (choosing.current) return
      choosing.current = true
      // Keep the initiating chat, even if another tab is selected during the picker.
      const attach = attachPathsRef.current
      try { await attach(await pickFiles()) } catch (error) { reportError(error) }
      finally { choosing.current = false }
    }
    window.addEventListener('mrmak-file-drop', nativeDrop)
    window.addEventListener('mrmak-attach-file', pick)
    return () => { window.removeEventListener('mrmak-file-drop', nativeDrop); window.removeEventListener('mrmak-attach-file', pick) }
  }, [id])
  useEffect(() => {
    if (!host.current) return
    // Files are shown in their folder; the path may be relative to the chat folder.
    const revealPath = (path: string) => { api('/reveal', { path, sessionId: id }).catch(reportError) }
    const openPath = (path: string) => {
      if (/\.md$/i.test(path)) api('/preview/show', { path, sessionId: id }).catch(reportError)
      else revealPath(path)
    }
    const openLink = (event: MouseEvent, text: string) => {
      event.preventDefault()
      try {
        const url = new URL(text), file = fileUrlPath(url)
        if (url.protocol === 'https:' || url.protocol === 'http:') openWebLink(url.href, event.ctrlKey || event.metaKey)
        else if (file) openPath(file)
      } catch { /* Invalid terminal text is not a web link. */ }
    }
    // Automatic focus leaves a text field the person is typing in elsewhere, such as a tab rename.
    const focusIdle = () => {
      if (!focusedRef.current) return
      const active = document.activeElement as HTMLElement | null
      if (active && !host.current?.contains(active) && (active.matches('input, textarea, select') || active.isContentEditable)) return
      terminal.focus()
    }
    const terminal = new Terminal({
      fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace', fontSize: 13, lineHeight: 1.18,
      cursorBlink: true, cursorStyle: 'bar', scrollback: 3000, allowTransparency: false, allowProposedApi: true,
      theme: originalTheme,
      // macOS: Option types the layout's characters (@, {, | on many non-US layouts),
      // as in Terminal.app. Settings can turn it into Meta; see the effect below.
      macOptionIsMeta: false,
      // xterm forces a selection over terminal mouse tracking with Shift elsewhere, Option+click on macOS.
      macOptionClickForcesSelection: true,
      linkHandler: { activate: openLink },
    })
    const fit = new FitAddon(); terminal.loadAddon(fit); terminal.loadAddon(new WebLinksAddon(openLink)); terminal.open(host.current)
    const checkPaths = pathChecker(paths => api<{ found: PathKinds }>('/paths/check', { sessionId: id, paths }).then(result => result.found))
    const pathLinks = terminal.registerLinkProvider(terminalPathLinks(terminal, checkPaths, openPath))
    // Agent chats show a folder icon after each existing path on screen.
    const pathIcons = agent === 'shell' ? null : terminalPathIcons(terminal, checkPaths, revealPath)
    let iconTimer = 0
    const showIcons = () => { clearTimeout(iconTimer); iconTimer = window.setTimeout(() => void pathIcons?.scan(), 300) }
    const scrolled = terminal.onScroll(showIcons), resized = terminal.onResize(showIcons)
    terminalRef.current = terminal; fitRef.current = fit
    let sequence = -1
    let ready = false
    let queued: { sequence: number; data: string }[] = []
    const clipboardGate = terminalClipboardGate(), element = host.current
    // macOS only: the clipboard write must start inside the gesture (see deferredClipboardWrite).
    let pendingCopy: PendingCopy | null = null, pendingTimer = 0
    const dropCopy = () => { clearTimeout(pendingTimer); pendingCopy?.cancel(); pendingCopy = null }
    const arm = (event: Event, deferred = true) => {
      clipboardGate.arm(event.isTrusted)
      if (!isMac || !event.isTrusted) return
      dropCopy()
      if (!deferred) return
      pendingCopy = deferredClipboardWrite(navigator.clipboard, reportError)
      pendingTimer = window.setTimeout(dropCopy, terminalCopyWindow)
    }
    let pointer: { x: number; y: number } | null = null
    const selectionStart = (event: PointerEvent) => { pointer = event.isTrusted && event.button === 0 ? { x: event.clientX, y: event.clientY } : null }
    const selectionEnd = (event: PointerEvent) => {
      if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 3) arm(event)
      pointer = null
    }
    // Cmd+C with a selection already writes it synchronously below; do not race it.
    const copyGesture = (event: KeyboardEvent) => { if (modKey(event) && event.key.toLowerCase() === 'c') arm(event, !terminal.hasSelection()) }
    const multipleClick = (event: MouseEvent) => { if (event.detail >= 2) arm(event) }
    const cancelCopy = () => { pointer = null; clipboardGate.clear(); dropCopy() }
    element.addEventListener('pointerdown', selectionStart, true)
    element.addEventListener('pointerup', selectionEnd, true)
    element.addEventListener('keydown', copyGesture, true)
    element.addEventListener('click', multipleClick, true)
    window.addEventListener('blur', cancelCopy)
    document.addEventListener('visibilitychange', cancelCopy)
    const clipboard = terminal.parser.registerOscHandler(52, data => {
      const text = clipboardGate.read(data, ready, document.visibilityState === 'visible' && document.hasFocus() && element.contains(document.activeElement))
      if (text !== null && pendingCopy) { pendingCopy.fill(text); pendingCopy = null; clearTimeout(pendingTimer) }
      else if (text !== null) navigator.clipboard.writeText(text).catch(reportError)
      return true
    })
    let repaintTimer = 0
    const resize = () => {
      if (!host.current?.clientWidth || !host.current?.clientHeight) return
      fit.fit()
      // A real size also ends a pending repaint below.
      clearTimeout(repaintTimer); repaintTimer = 0
      sendEvent({ type: 'resize', id, cols: terminal.cols, rows: terminal.rows })
    }
    // A fullscreen CLI such as Claude Code redraws only the cells that changed and trusts
    // that the screen still shows its last frame. A restored screen can differ from it, and
    // every later frame then draws over stale text. A resize makes it clear the screen and
    // repaint everything: fit already causes one when the size changed, otherwise change the
    // height for a moment. Unix merges two quick SIGWINCH signals into one that reports the
    // unchanged size, so the real size follows after a pause.
    const repaint = (cols: number, rows: number) => {
      if (terminal.buffer.active.type !== 'alternate' || terminal.cols !== cols || terminal.rows !== rows) return
      if (!host.current?.clientWidth || !host.current?.clientHeight) return
      clearTimeout(repaintTimer)
      sendEvent({ type: 'resize', id, cols, rows: rows > 5 ? rows - 1 : rows + 1 })
      repaintTimer = window.setTimeout(() => { repaintTimer = 0; sendEvent({ type: 'resize', id, cols: terminal.cols, rows: terminal.rows }) }, 120)
    }
    const subscribe = () => { ready = false; queued = []; sendEvent({ type: 'subscribe', id, additive: true }) }
    const off = onServiceEvent(event => {
      if (event.type === 'connected') subscribe()
      if (event.type === 'disconnected') ready = false
      if (event.type === 'screen-cleared' && event.id === id) subscribe()
      if (event.type === 'snapshot' && event.session?.id === id) {
        sequence = event.sequence ?? 0
        pathIcons?.clear()
        terminal.reset()
        terminal.resize(event.session.cols, event.session.rows)
        const { cols, rows } = event.session
        terminal.write(event.data || '', () => {
          ready = true
          for (const chunk of queued) if (chunk.sequence > sequence) { terminal.write(chunk.data); sequence = chunk.sequence }
          queued = []; resize(); repaint(cols, rows); focusIdle()
        })
      }
      if (event.type === 'output' && event.id === id) {
        if (!ready) { queued.push({ data: event.data || '', sequence: event.sequence || 0 }); return }
        if ((event.sequence || 0) > sequence) { terminal.write(event.data || ''); sequence = event.sequence || 0 }
      }
    })
    // A Codex side thread (/btw) lists keys in its bottom row; show them as buttons.
    let footerTimer = 0
    const readFooter = () => {
      clearTimeout(footerTimer)
      footerTimer = window.setTimeout(() => {
        if (agent !== 'codex') return
        // The last few non-empty rows on screen; rows below the CLI's output stay blank.
        const buffer = terminal.buffer.active, rows: string[] = []
        for (let y = buffer.baseY + terminal.rows - 1; y >= buffer.baseY && rows.length < 4; y--) {
          const text = buffer.getLine(y)?.translateToString(true) || ''
          if (text.trim()) rows.push(text)
        }
        const found = sideThreadKeys(rows)
        setFooterKeys(current => current.join() === found.join() ? current : found)
      }, 150)
    }
    const written = terminal.onWriteParsed(() => { readFooter(); showIcons() })
    const input = terminal.onData(data => {
      // Terminal protocol replies intentionally contain ASCII control characters. The
      // service's own terminal already answered them, so this copy would reach the CLI
      // as typed text. That covers mode reports (DECRQM, `CSI ? 2004 ; 1 $ y`), which
      // Codex 0.177 asks for at start, alone or several in one chunk.
      // eslint-disable-next-line no-control-regex
      const deviceReply = /^(?:\x1b\[[?>0-9;]*[RcnIO]|\x1b\[\??[0-9;]*\$y|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))+$/.test(data)
      if (ready && !deviceReply) sendEvent({ type: 'input', id, data })
    })
    // Dictation and automation tools can send a shortcut without a scan code. It then has no
    // `code` and its `key` is the layout's letter, so the virtual key the browser acts on counts too.
    const letter = (event: KeyboardEvent, name: string) => event.code === `Key${name}` || event.key.toUpperCase() === name || event.keyCode === name.charCodeAt(0)
    terminal.attachCustomKeyEventHandler(event => {
      // Windows/Linux: agent chats use Ctrl+C exclusively for copy. Even an empty
      // selection must not send ETX to the CLI or terminate its wrapper process.
      // macOS: Cmd+C copies and Ctrl+C reaches the CLI, as in Terminal.app.
      const copy = isMac ? event.metaKey : event.ctrlKey && (agent !== 'shell' || event.shiftKey)
      if (copy && !event.altKey && letter(event, 'C')) {
        event.preventDefault(); event.stopPropagation()
        const selection = terminal.getSelection()
        if (event.type === 'keydown' && !event.repeat && selection) navigator.clipboard.writeText(selection).catch(reportError)
        return false
      }
      // Codex switches a side thread with Ctrl+/, which xterm.js would send as Ctrl+Shift+- through ConPTY.
      if (agent === 'codex' && isWindows && event.ctrlKey && !event.altKey && !event.shiftKey && event.code === 'Slash') {
        event.preventDefault()
        if (event.type === 'keydown' && ready) sendEvent({ type: 'input', id, data: sideKeys['ctrl+/'].data })
        return false
      }
      if (event.type !== 'keydown') return true
      // Leave paste to the DOM clipboard event; do not send Ctrl+V (Cmd+V on macOS) to the CLI.
      if (modKey(event) && letter(event, 'V')) return false
      // App shortcuts belong to Chats, not the terminal.
      if ((event.ctrlKey && event.code === 'Tab') || (modKey(event) && event.shiftKey && ['KeyP', 'KeyT', 'KeyH', 'KeyW'].includes(event.code)) || ((isMac ? event.metaKey : event.altKey) && /^Digit[1-9]$/.test(event.code))) return false
      return true
    })
    // Agent TUIs can enable mouse reporting even in the normal buffer. Keep
    // wheel navigation local whenever there is actual scrollback to browse.
    let wheelRemainder = 0
    terminal.attachCustomWheelEventHandler(event => {
      if (agent === 'shell' || event.ctrlKey || !event.deltaY || terminal.buffer.active.type !== 'normal' || !terminal.buffer.active.baseY) return true
      event.preventDefault()
      wheelRemainder += event.deltaMode === 1 ? event.deltaY : event.deltaMode === 2 ? event.deltaY * terminal.rows : event.deltaY / (Number(terminal.options.fontSize || 13) * 1.5)
      const lines = Math.trunc(wheelRemainder)
      if (lines) { terminal.scrollLines(lines); wheelRemainder -= lines }
      return false
    })
    const paste = (event: ClipboardEvent) => {
      if (!event.clipboardData) return
      event.preventDefault(); event.stopImmediatePropagation()
      const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
      if (images.length) { pasteImagesRef.current(images); return }
      const text = event.clipboardData.getData('text/plain')
      if (text) terminal.paste(text)
    }
    element.addEventListener('paste', paste, true)
    const observer = new ResizeObserver(resize); observer.observe(host.current)
    subscribe()
    const focus = () => focusIdle()
    window.addEventListener('focus', focus)
    return () => {
      // A tab closed mid-repaint must not leave the CLI one row short.
      if (repaintTimer) { clearTimeout(repaintTimer); sendEvent({ type: 'resize', id, cols: terminal.cols, rows: terminal.rows }) }
      off(); input.dispose(); written.dispose(); clearTimeout(footerTimer); clipboard.dispose(); pathLinks.dispose(); dropCopy(); observer.disconnect()
      scrolled.dispose(); resized.dispose(); clearTimeout(iconTimer); pathIcons?.dispose()
      element.removeEventListener('pointerdown', selectionStart, true); element.removeEventListener('pointerup', selectionEnd, true); element.removeEventListener('keydown', copyGesture, true)
      element.removeEventListener('click', multipleClick, true)
      window.removeEventListener('blur', cancelCopy); document.removeEventListener('visibilitychange', cancelCopy)
      element.removeEventListener('paste', paste, true); window.removeEventListener('focus', focus); clearTimeout(statusTimer.current)
      onAttachmentStatus(id, ''); terminal.dispose(); terminalRef.current = null; fitRef.current = null
    }
  }, [id, agent, onAttachmentStatus])
  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) return
    terminal.options.theme = terminalTheme(appearance, resolved)
    terminal.options.minimumContrastRatio = 4.5
    if (appearance === 'focus') return decorateTerminal(terminal, agent, terminalRoleColors(resolved))
  }, [id, agent, appearance, resolved])
  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.macOptionIsMeta = optionMeta
  }, [id, agent, optionMeta])
  useEffect(() => {
    if (terminalRef.current) { terminalRef.current.options.fontSize = fontSize; fitRef.current?.fit(); sendEvent({ type: 'resize', id, cols: terminalRef.current.cols, rows: terminalRef.current.rows }) }
  }, [fontSize, id])
  useEffect(() => {
    const focus = (event: Event) => { if ((event as CustomEvent<{ id: string }>).detail.id === id && focusedRef.current) terminalRef.current?.focus() }
    window.addEventListener('mrmak-dictation-inserted', focus)
    return () => window.removeEventListener('mrmak-dictation-inserted', focus)
  }, [id])
  return <div ref={area} className={`terminal-area ${appearance === 'focus' ? 'terminal-focus' : ''}`} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'none' }} onDrop={event => { event.preventDefault(); event.stopPropagation(); setDragging(false); reportError(`Drop original files or folders from ${fileManager} into Mr. Свин Desktop. Paste clipboard images with ${modLabel}V.`) }}>
    <div ref={host} className="terminal-host" aria-label="Interactive agent terminal" />
    {footerKeys.length > 0 && <div className="terminal-keys" role="toolbar" aria-label="Side thread keys">
      {footerKeys.map(key => <button key={key} type="button" onMouseDown={event => event.preventDefault()} onClick={() => { sendEvent({ type: 'input', id, data: sideKeys[key].data }); terminalRef.current?.focus() }}>{sideKeys[key].label}<kbd>{key === 'f2' ? 'F2' : key.replace('ctrl', 'Ctrl').replace(/\+c$/, '+C')}</kbd></button>)}
    </div>}
    {dragging && <div className="terminal-drop"><Icon name="attach" size={30} /><strong>Drop to insert paths</strong><span>Files, folders and images</span></div>}
  </div>
}
