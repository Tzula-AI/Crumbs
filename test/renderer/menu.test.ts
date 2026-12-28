import { describe, expect, it } from 'vitest'
import { close, show } from '@/ui/menuState'

describe('menus opened one after another', () => {
  it('keeps a menu that an entry of the previous menu opened when the previous one closes', () => {
    const first = show(null, 'tile menu')
    const second = show(first, 'boards')
    expect(close(second, first.key)).toEqual({ key: second.key, open: true, content: 'boards' })
  })

  it('closes the menu that asked to close', () => {
    const only = show(null, 'tile menu')
    expect(close(only, only.key)?.open).toBe(false)
    expect(close(null, 1)).toBeNull()
  })
})
