import { isSvg } from '../filetypes'
import { parseHtml } from '../page/html'

const sniffedBytes = 64 * 1024
const mostLegacyLetters = 0.3
const controlCharacter = /[\x00-\x08\x0e-\x1a\x1c-\x1f]/
const htmlStart = /^\s*(<!doctype html|<html[\s>]|<head[\s>]|<body[\s>])/i

export function plainTextOf(bytes: Uint8Array): string {
  if (isSvg(bytes)) return ''
  const text = decodeText(bytes)
  if (text.startsWith('{\\rtf')) return ''
  if (!htmlStart.test(text)) return text.trim()
  const page = parseHtml(text)
  return [page.title, page.text].filter(Boolean).join('\n')
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  const start = bytes.subarray(0, sniffedBytes)
  if (controlCharacter.test(new TextDecoder('latin1').decode(start))) return ''
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true })
  } catch {
    const legacyLetters = start.reduce((count, byte) => count + (byte >= 0x80 ? 1 : 0), 0)
    return legacyLetters <= start.length * mostLegacyLetters ? new TextDecoder('windows-1252').decode(bytes) : ''
  }
}
