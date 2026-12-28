type Save = () => unknown

const unsaved = new Set<Save>()

export function holdUnsaved(save: Save): () => void {
  unsaved.add(save)
  return () => void unsaved.delete(save)
}

export async function saveUnfinished(): Promise<void> {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  await Promise.allSettled([...unsaved].map(async save => save()))
}

export class DelayedSave {
  private waiting: { save: Save; timer: NodeJS.Timeout; release: () => void } | null = null

  constructor(private readonly delayMs: number) {}

  later(save: Save): void {
    this.forget()
    this.waiting = { save, timer: setTimeout(() => this.now(), this.delayMs), release: holdUnsaved(() => this.now()) }
  }

  now(): unknown {
    const { waiting } = this
    this.forget()
    return waiting?.save()
  }

  private forget(): void {
    if (!this.waiting) return
    clearTimeout(this.waiting.timer)
    this.waiting.release()
    this.waiting = null
  }
}
