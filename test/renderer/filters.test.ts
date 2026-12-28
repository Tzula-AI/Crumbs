import { describe, expect, it } from 'vitest'
import type { ItemType } from '@shared/types'
import { FILTERS, typesOf } from '@/library/filters'

describe('library filters', () => {
  it('gives every type of save exactly one filter', () => {
    const all: ItemType[] = ['image', 'component', 'video', 'sound', 'music', 'colour', 'link', 'note', 'file']
    const covered = FILTERS.flatMap(filter => filter.types)
    expect([...covered].sort()).toEqual([...all].sort())
  })

  it('treats an unknown filter as everything', () => {
    expect(typesOf('nonsense')).toEqual([])
    expect(typesOf('audio')).toEqual(['sound', 'music'])
  })
})
