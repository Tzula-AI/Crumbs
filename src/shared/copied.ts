import type { HexColor, SaveInput } from './types'

export const SECRET_COPY = 'That was marked as secret, so it was not saved.'

export function inputOfText(text: string): SaveInput | null {
  const words = text.trim()
  if (!words) return null
  if (/^https?:\/\/\S+$/i.test(words) && URL.canParse(words)) return { kind: 'url', url: words }
  const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(words)?.[1].toLowerCase()
  if (!digits) return { kind: 'text', text: words }
  const color: HexColor = `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`
  return { kind: 'colour', colors: [color] }
}
