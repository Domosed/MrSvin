export default function ChatDivider({ ratio, change }: { ratio: number; change: (value: number) => void }) {
  const bounds = (element: HTMLElement) => {
    const rect = element.parentElement!.getBoundingClientRect()
    const min = Math.min(.4, 280 / Math.max(1, rect.width))
    return { rect, min, max: 1 - min }
  }
  const clamp = (element: HTMLElement, value: number) => { const { min, max } = bounds(element); return Math.max(min, Math.min(max, value)) }
  return <div className="chat-divider" role="separator" aria-label="Ширина панелей чатов" aria-orientation="vertical" aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(ratio * 100)} tabIndex={0}
    title="Перетащите границу · двойной щелчок — поровну" onDoubleClick={() => change(.5)}
    onPointerDown={event => { if (event.button === 0) { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId) } }}
    onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { const { rect } = bounds(event.currentTarget); change(clamp(event.currentTarget, (event.clientX - rect.left) / rect.width)) } }}
    onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId) }}
    onKeyDown={event => { const next = event.key === 'ArrowLeft' ? ratio - .05 : event.key === 'ArrowRight' ? ratio + .05 : event.key === 'Home' ? .2 : event.key === 'End' ? .8 : null; if (next !== null) { event.preventDefault(); change(clamp(event.currentTarget, next)) } }} />
}
