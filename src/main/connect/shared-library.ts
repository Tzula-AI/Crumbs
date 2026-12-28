import type { Board, Item, Query, Style } from '@shared/types'
import type { Engine } from '../engine/contract'

export type LibraryReader = Pick<Engine, 'findShared' | 'get' | 'boards' | 'stylesForAgents'>

const isShared = (item: Item) => !item.isPrivate && item.binnedAt === null

export class SharedLibrary {
  constructor(private readonly engine: LibraryReader) {}

  async find(query: Query, wanted: number): Promise<Item[]> {
    return (await this.engine.findShared({ ...query, limit: wanted })).items
  }

  async item(id: string): Promise<Item | null> {
    const item = await this.engine.get(id)
    return item && isShared(item) ? item : null
  }

  async boards(): Promise<Board[]> {
    return this.withoutHidden(await this.engine.boards(), (boardId) => ({ boardId }))
  }

  styles(): Promise<Style[]> {
    return this.engine.stylesForAgents()
  }

  private async withoutHidden<T extends { id: string; count: number }>(groups: T[], queryFor: (id: string) => Query): Promise<T[]> {
    const mayShow = await Promise.all(groups.map(async ({ id, count }) => !count || (await this.find(queryFor(id), 1)).length > 0))
    return groups.filter((_, index) => mayShow[index])
  }
}
