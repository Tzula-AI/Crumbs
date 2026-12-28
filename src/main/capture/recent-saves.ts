import type { Item } from '@shared/types'

interface Entry {
  saving: Promise<Item>
  id: string
}

export class RecentSaves {
  private entries: Entry[] = []

  add(saving: Promise<Item>): void {
    const entry: Entry = { saving, id: '' }
    this.entries.push(entry)
    saving.then(({ id }) => {
      if (!this.entries.includes(entry)) return
      this.entries = this.entries.filter((other) => other === entry || other.id !== id)
      entry.id = id
    }, () => this.forget(saving))
  }

  forget(saving: Promise<Item>): void {
    this.entries = this.entries.filter((entry) => entry.saving !== saving)
  }

  forgetItem(id: string): void {
    this.entries = this.entries.filter((entry) => entry.id !== id)
  }

  takeLast(): Promise<Item> | undefined {
    return this.entries.pop()?.saving
  }
}
