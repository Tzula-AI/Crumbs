import type { GlassArea } from '@shared/capture'

const NATIVE = "[data-glass~='native']"

function radiusOf(element: Element, width: number, height: number): number {
  const written = getComputedStyle(element).borderTopLeftRadius
  const radius = written.endsWith('%') ? (Number.parseFloat(written) / 100) * Math.min(width, height) : Number.parseFloat(written)
  return Math.min(radius || 0, width / 2, height / 2)
}

function areasNow(): GlassArea[] {
  return [...document.querySelectorAll(NATIVE)].flatMap((element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return width && height ? [{ x, y, width, height, radius: radiusOf(element, width, height) }] : []
  })
}

export function reportGlass(): void {
  const root = document.documentElement
  let told = '[]'
  let frame = 0
  const tell = () => {
    frame = 0
    const areas = areasNow()
    const written = JSON.stringify(areas)
    if (written !== told) window.crumbs.capture.setGlass(areas)
    told = written
    if (areas.length && document.getAnimations().some(({ playState }) => playState === 'running')) soon()
  }
  const soon = () => { frame ||= requestAnimationFrame(tell) }
  const changes = new MutationObserver(soon)
  const follow = () => {
    changes.disconnect()
    window.removeEventListener('resize', soon)
    root.removeEventListener('load', soon, true)
    if (root.dataset.look !== 'glass') return
    changes.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-glass', 'style', 'class'] })
    window.addEventListener('resize', soon)
    root.addEventListener('load', soon, true)
    soon()
  }
  new MutationObserver(follow).observe(root, { attributes: true, attributeFilter: ['data-look'] })
  follow()
}
