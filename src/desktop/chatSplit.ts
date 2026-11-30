export type SplitSide = 'left' | 'right'
export interface ChatSplit { left: string; right: string; focused: SplitSide }

// Keep the other pane when tabs, shortcuts or a native navigation select a chat.
export function resolveSplit(split: ChatSplit | null, selected: string | undefined, open: string[]): ChatSplit | null {
  if (!split || !selected || split.left === split.right || !open.includes(split.left) || !open.includes(split.right)) return null
  const focused = selected === split.left ? 'left' : selected === split.right ? 'right' : split.focused
  if (split[focused] === selected && split.focused === focused) return split
  return { ...split, [focused]: selected, focused }
}

export function readSplit(key: string): ChatSplit | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    return value && typeof value.left === 'string' && typeof value.right === 'string' && ['left', 'right'].includes(value.focused) ? value : null
  } catch { return null }
}

export function readSplitRatio(key: string): number {
  try { const value = Number(localStorage.getItem(key)); return value >= .2 && value <= .8 ? value : .5 } catch { return .5 }
}
