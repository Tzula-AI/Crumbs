type Written = (name: string) => string | undefined

const NEAR = 1
const px = (value: string) => Number.parseFloat(value) || 0
const roundedUp = (length: number) => `${Math.ceil(length * 100) / 100}px`

export function writtenSizes(element: Element, style: CSSStyleDeclaration): Written {
  if ('computedStyleMap' in element) {
    const map = element.computedStyleMap()
    return (name) => map.get(name)?.toString()
  }
  return (name) => fromLayout(element as Element, style, name)
}

function fromLayout(element: Element, style: CSSStyleDeclaration, name: string): string | undefined {
  const value = style.getPropertyValue(name)
  switch (name) {
    case 'width': return value === 'auto' || fillsItsParent(element, style) ? undefined : roundedUp(px(value))
    case 'height': return value === 'auto' || endsWithItsContent(element, style) ? undefined : roundedUp(px(value))
    case 'grid-template-columns': return value.includes(' ') ? value : undefined
    case 'grid-template-rows': case 'right': case 'bottom': return undefined
    case 'top': case 'left': return style.position === 'relative' && value === '0px' ? undefined : value
    default: return value
  }
}

function fillsItsParent(element: Element, style: CSSStyleDeclaration): boolean {
  const parent = element.parentElement
  if (!parent || /^(absolute|fixed)$/.test(style.position) || style.float !== 'none' || /^inline/.test(style.display)) return false
  const around = getComputedStyle(parent)
  const isRow = around.display.includes('flex') && around.flexDirection.startsWith('row')
  if (isRow) return px(style.flexGrow) > 0
  const wide = parent.getBoundingClientRect().width - px(around.paddingLeft) - px(around.paddingRight) - px(around.borderLeftWidth) - px(around.borderRightWidth)
  return Math.abs(wide - element.getBoundingClientRect().width - px(style.marginLeft) - px(style.marginRight)) <= NEAR
}

function endsWithItsContent(element: Element, style: CSSStyleDeclaration): boolean {
  if (!element.childNodes.length) return false
  const inside = element.ownerDocument.createRange()
  inside.selectNodeContents(element)
  const { bottom } = inside.getBoundingClientRect()
  const floor = element.getBoundingClientRect().bottom - px(style.paddingBottom) - px(style.borderBottomWidth)
  return Math.abs(floor - bottom) <= Math.max(NEAR, px(style.lineHeight) - px(style.fontSize))
}
