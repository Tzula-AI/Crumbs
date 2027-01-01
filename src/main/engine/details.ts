import type { ComponentDetails, HexColor } from '@shared/types'
import { colorName } from './colornames'
import type { ItemRow } from './library'

type DetailedRow = Pick<ItemRow, 'type' | 'file_name' | 'component' | 'hides_part' | 'palette' | 'sound_words'>

export function componentOf(row: Pick<ItemRow, 'component' | 'hides_part'>): ComponentDetails | null {
  return row.component && !row.hides_part ? (JSON.parse(row.component) as ComponentDetails) : null
}

export function namedColors(row: Pick<ItemRow, 'palette'>): string[] {
  return (JSON.parse(row.palette) as HexColor[]).map((hex) => `${hex} ${colorName(hex)}`)
}

export function detailWords(row: DetailedRow): string {
  const component = componentOf(row)
  const fonts = component ? new Set(component.fonts.map(({ family }) => family)) : []
  return [row.file_name, component?.name, ...fonts, ...(row.type === 'colour' ? namedColors(row) : []), ...(JSON.parse(row.sound_words) as string[])].filter(Boolean).join('\n')
}
