export interface StreamEvent {
  type?: unknown
  delta?: unknown
  response?: unknown
  [field: string]: unknown
}

const maxEventLength = 8_000_000

export async function* eventsOf(response: Response): AsyncGenerator<StreamEvent> {
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) return
  let waiting = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      const lines = (waiting + (done ? '\n' : value)).split(/\r?\n/)
      waiting = lines.pop()!
      if (waiting.length > maxEventLength) return
      for (const line of lines) {
        const event = line.startsWith('data:') ? parseEvent(line.slice(5)) : null
        if (event) yield event
      }
      if (done) return
    }
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}

function parseEvent(data: string): StreamEvent | null {
  if (data.trim() === '[DONE]') return { type: 'finished' }
  try {
    const event: unknown = JSON.parse(data)
    return typeof event === 'object' ? (event as StreamEvent | null) : null
  } catch {
    return null
  }
}
