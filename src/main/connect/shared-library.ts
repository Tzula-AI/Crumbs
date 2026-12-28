import type { Board, Item, Query, Style } from '@shared/types'
import type { Engine } from '../engine/contract'

export type LibraryReader = Pick<Engine, 'query' | 'get' | 'boards' | 'styles'>

const PAGE_SIZE = 200

const isShared = (item: Item) => !item.isPrivate && item.binnedAt === null

export class SharedLibrary {
  constructor(private readonly engine: LibraryReader) {}

  async find(query: Query, wanted: number): Promise<Item[]> {
    const found: Item[] = []
    for (let offset = 0; found.length < wanted; offset += PAGE_SIZE) {
      const { items } = await this.engine.query({ ...query, isInBin: false, limit: PAGE_SIZE, offset })
      found.push(...items.filter(isShared))
      if (items.length < PAGE_SIZE) break
    }
    return found.slice(0, wanted)
  }

  async item(id: string): Promise<Item | null> {
    const item = await this.engine.get(id)
    return item && isShared(item) ? item : null
  }

  async boards(): Promise<Board[]> {
    return this.withoutHidden(await this.engine.boards(), (boardId) => ({ boardId }))
  }

  async styles(): Promise<Style[]> {
    return this.withoutHidden(await this.engine.styles(), (styleId) => ({ styleId }))
  }

  private async withoutHidden<T extends { id: string; count: number }>(groups: T[], queryFor: (id: string) => Query): Promise<T[]> {
    const mayShow = await Promise.all(groups.map(async ({ id, count }) => !count || (await this.find(queryFor(id), 1)).length > 0))
    return groups.filter((_, index) => mayShow[index])
  }
}
