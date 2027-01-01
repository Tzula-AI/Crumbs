type Save = () => unknown

const unsaved = new Set<Save>()

export function holdUnsaved(save: Save): () => void {
  unsaved.add(save)
  return () => void unsaved.delete(save)
}

export function keepUntilSaved<T>(saving: Promise<T>): Promise<T> {
  const release = holdUnsaved(() => saving)
  saving.then(release, release)
  return saving
}

export function saveUnfinished(): Promise<boolean> {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  return saveAll()
}

let lastChange: Promise<unknown> = Promise.resolve()

export function afterSaving<T>(change: () => Promise<T>): Promise<T> {
  const done = lastChange.then(async () => {
    if (!await saveAll()) throw new Error('What you typed could not be saved, so nothing else was changed. Try again.')
    return change()
  })
  lastChange = done.catch(() => undefined)
  return done
}

async function saveAll(): Promise<boolean> {
  const saves = await Promise.allSettled([...unsaved].map(async save => save()))
  return saves.every(({ status }) => status === 'fulfilled')
}

export class DelayedSave {
  private waiting: { save: Save; timer?: NodeJS.Timeout; release: () => void } | null = null

  private turn = 0

  constructor(private readonly delayMs: number) {}

  later(save: Save): void {
    this.hold(save, setTimeout(() => this.now(), this.delayMs))
  }

  now(): unknown {
    const { waiting, turn } = this
    this.forget()
    if (!waiting) return
    const saving = keepUntilSaved(new Promise(resolve => resolve(waiting.save())))
    saving.catch(() => { if (!this.waiting && this.turn === turn) this.hold(waiting.save) })
    return saving
  }

  finish(): void {
    this.turn++
    this.now()
    this.turn++
  }

  private hold(save: Save, timer?: NodeJS.Timeout): void {
    this.forget()
    this.waiting = { save, timer, release: holdUnsaved(() => this.now()) }
  }

  private forget(): void {
    if (!this.waiting) return
    clearTimeout(this.waiting.timer)
    this.waiting.release()
    this.waiting = null
  }
}
