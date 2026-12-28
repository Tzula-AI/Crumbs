const ON_TOP = ':popover-open, :modal, :fullscreen'
const PLAIN: Partial<Record<keyof CSSStyleDeclaration, string>> = {
  opacity: '1', visibility: 'visible', filter: 'none', clipPath: 'none', maskImage: 'none', mixBlendMode: 'normal', transform: 'none', translate: 'none', rotate: 'none', scale: 'none'
}
const SAMPLES = [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]

export class CoverCheck {
  private below = new Set<Element>()

  constructor(private readonly host: HTMLElement) {}

  rememberWhatIsBelow(): void {
    this.below = new Set(document.querySelectorAll(ON_TOP))
  }

  isInPlainSight(element: Element): boolean {
    const { host, below } = this
    const style = getComputedStyle(host)
    if (Object.entries(PLAIN).some(([name, wanted]) => style[name as keyof CSSStyleDeclaration] !== wanted)) return false
    if ([...document.querySelectorAll(ON_TOP)].some((other) => other !== host && !below.has(other))) return false
    const { left, top, width, height } = element.getBoundingClientRect()
    return SAMPLES.every(([across, down]) => document.elementFromPoint(left + width * across, top + height * down) === host)
  }
}
