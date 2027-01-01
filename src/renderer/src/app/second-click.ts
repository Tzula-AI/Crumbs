const events = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick'] as const
const longestGapMs = 500
const farthestPx = 5

export function ignoreSecondClick(first: Pick<MouseEvent, 'detail' | 'timeStamp' | 'clientX' | 'clientY'>): void {
  if (!first.detail) return
  const listening = new AbortController()
  const isRepeat = (event: MouseEvent) => event.type === 'pointerdown'
    ? event.timeStamp - first.timeStamp < longestGapMs && Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) < farthestPx
    : event.detail > 1
  const check = (event: MouseEvent) => {
    if (isRepeat(event)) {
      event.stopImmediatePropagation()
      if (event.type !== 'pointerdown') event.preventDefault()
    } else if (event.type === 'mousedown') listening.abort()
  }
  for (const name of events) window.addEventListener(name, check, { capture: true, signal: listening.signal })
}
