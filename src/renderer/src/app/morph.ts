export interface MorphOrigin { id: string; rect: DOMRect }

let origin: MorphOrigin | null = null
let sequence: string[] = []

export const morph = {
  from(id: string, element: Element | null) { origin = element ? { id, rect: element.getBoundingClientRect() } : null },
  take(id: string): DOMRect | null {
    const rect = origin?.id === id ? origin.rect : null
    origin = null
    return rect
  }
}

export const itemSequence = {
  set(ids: string[]) { sequence = ids },
  neighbour(id: string, step: 1 | -1): string | null {
    const index = sequence.indexOf(id)
    return index < 0 ? null : sequence[index + step] ?? null
  }
}
