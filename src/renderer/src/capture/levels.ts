import type { Part } from '@shared/capture'

export function startLevel(levels: readonly Pick<Part, 'id' | 'kind'>[]): number {
  const video = levels.findLastIndex(({ id, kind }) => kind === 'video' && id.startsWith('detected:'))
  if (video >= 0) return video
  const around = levels.findIndex(({ kind }) => kind !== 'text' && kind !== 'icon')
  return around > 0 && levels[around].kind === 'button' ? around : 0
}
