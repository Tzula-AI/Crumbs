import type { Board, Item, Query, Style } from '@shared/types'
import type { Engine } from '../engine/contract'

export type LibraryReader = Pick<Engine, 'findShared' | 'getShared' | 'boards' | 'stylesForAgents'>

export class SharedLibrary {
  constructor(private readonly engine: LibraryReader) {}

  async find(query: Query, wanted: number): Promise<Item[]> {
    return (await this.engine.findShared({ ...query, limit: wanted })).items
  }

  item(id: string): Promise<Item | null> {
    return this.engine.getShared(id)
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
