const PICKING = 'fakePicking'

function pickOn(target: HTMLElement, onPick: () => void) {
  const root = document.documentElement
  if (root.dataset[PICKING] !== undefined) return
  root.dataset[PICKING] = ''
  const look = document.createElement('style')
  look.textContent = `html[data-fake-picking], html[data-fake-picking] * { cursor: crosshair !important; } html[data-fake-picking] [data-practice]:hover { outline: 2px solid #fff; outline-offset: 2px; box-shadow: 0 0 0 5px rgb(0 0 0 / .35); }`
  document.head.append(look)
  const stop = () => {
    delete root.dataset[PICKING]
    look.remove()
    window.removeEventListener('click', onClick, true)
    window.removeEventListener('keydown', onKey, true)
  }
  const onClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    stop()
    if (target.contains(event.target as Node)) onPick()
  }
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') stop() }
  window.addEventListener('click', onClick, true)
  window.addEventListener('keydown', onKey, true)
}

export function fakeCapture(showsButton: boolean, onPick: (picture: HTMLImageElement) => void, otherwise: () => void) {
  const open = () => {
    const picture = document.querySelector<HTMLImageElement>('img[data-practice]')
    if (picture) pickOn(picture, () => onPick(picture))
    else otherwise()
  }
  window.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'Digit1') { event.preventDefault(); open() }
  })
  if (!showsButton) return open
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('aria-label', 'Crumbs floating button')
  button.dataset.fakeButton = ''
  button.style.cssText = 'position:fixed;left:20px;bottom:20px;z-index:2147483646;width:44px;height:44px;border-radius:50%;background:#111;color:#fff;box-shadow:0 6px 18px rgb(0 0 0 / .35), 0 0 0 1px rgb(255 255 255 / .16);display:grid;place-items:center'
  button.innerHTML = '<svg width="20" height="20" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="23" height="30" rx="5.5"/><rect x="34" y="7" width="23" height="19" rx="5.5"/><rect x="7" y="41" width="23" height="16" rx="5.5"/><circle cx="45.5" cy="43.5" r="10"/></svg>'
  button.addEventListener('click', event => { event.stopPropagation(); open() })
  document.body.append(button)
  return open
}
