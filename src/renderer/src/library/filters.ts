import type { ItemType } from '@shared/types'

export interface Filter { value: string; label: string; types: ItemType[] }

export const FILTERS: Filter[] = [
  { value: '', label: 'Everything', types: [] },
  { value: 'pictures', label: 'Pictures', types: ['image', 'component', 'colour'] },
  { value: 'videos', label: 'Videos', types: ['video'] },
  { value: 'audio', label: 'Audio', types: ['sound', 'music'] },
  { value: 'links', label: 'Links', types: ['link'] },
  { value: 'notes', label: 'Notes', types: ['note'] },
  { value: 'files', label: 'Files', types: ['file'] }
]

export function typesOf(filter: string): ItemType[] {
  return FILTERS.find(entry => entry.value === filter)?.types ?? []
}
