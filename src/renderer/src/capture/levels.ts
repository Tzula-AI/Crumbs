import type { Part } from '@shared/capture'

export function startLevel(levels: readonly Pick<Part, 'kind'>[]): number {
  const around = levels.findIndex(({ kind }) => kind !== 'text' && kind !== 'icon')
  return around > 0 && levels[around].kind === 'button' ? around : 0
}
