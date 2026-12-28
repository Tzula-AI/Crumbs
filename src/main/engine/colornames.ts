import { hexToLab, type Lab } from './colors'

const namesByHex: Record<string, string> = {
  '#000000': 'black', '#ffffff': 'white', '#808080': 'grey gray', '#c0c0c0': 'silver light grey gray', '#404040': 'charcoal dark grey gray',
  '#e02020': 'red', '#8b0000': 'dark red', '#800020': 'burgundy wine red', '#dc143c': 'crimson red', '#fa8072': 'salmon pink',
  '#ff7f50': 'coral orange', '#ff8800': 'orange', '#cc5500': 'burnt orange', '#c65d3b': 'terracotta orange', '#ffbf00': 'amber yellow',
  '#ffe000': 'yellow', '#e1ad01': 'mustard yellow', '#fff3b0': 'pale yellow', '#d4af37': 'gold yellow', '#fffdd0': 'cream', '#f5f5dc': 'beige',
  '#d2b48c': 'tan beige', '#8b4513': 'brown', '#4b2e1e': 'dark brown', '#808000': 'olive green', '#32cd32': 'lime green',
  '#20a040': 'green', '#0b5d2a': 'dark green', '#98ff98': 'mint green', '#9caf88': 'sage green', '#008080': 'teal', '#40e0d0': 'turquoise',
  '#00d5ff': 'cyan', '#87ceeb': 'sky light blue', '#1e60e0': 'blue', '#000080': 'navy dark blue', '#4169e1': 'royal blue',
  '#4b0082': 'indigo purple', '#800080': 'purple', '#8a2be2': 'violet purple', '#c8a2c8': 'lilac light purple', '#e6e6fa': 'lavender light purple',
  '#ff00ff': 'magenta pink', '#ff69b4': 'pink', '#ffc0cb': 'light pink', '#708090': 'slate blue grey gray'
}

const named = Object.entries(namesByHex).map(([hex, name]) => ({ name, lab: hexToLab(hex)! }))

export function colorName(hex: string): string {
  const lab = hexToLab(hex)
  if (!lab) return ''
  let nearest = named[0]
  for (const candidate of named) if (apart(candidate.lab, lab) < apart(nearest.lab, lab)) nearest = candidate
  return nearest.name
}

const apart = (one: Lab, other: Lab) => Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2])
