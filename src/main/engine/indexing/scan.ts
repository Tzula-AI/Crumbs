export type VectorSource = 'views' | 'embeddings'

export type ScanRequest =
  | { id: number; source: VectorSource; space: string; wanted: Float32Array; allowed: Int32Array }
  | { changed: number }

export interface ScanAnswer {
  id: number
  seqs: Int32Array
  scores: Float32Array
  parts: Int32Array
}

export function scan(): void {
  const { parentPort, workerData } = process.getBuiltinModule('node:worker_threads')
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const forgetAfterMs = 5 * 60_000
  const largest = 127
  const roomToGrow = 1.25
  const db = new DatabaseSync(workerData as string, { readOnly: true })
  const columns = {
    views: 'item_seq AS seq, part, format, vector FROM views',
    embeddings: `item_seq AS seq, 0 AS part, 'f32' AS format, vector FROM embeddings`
  }

  interface Row {
    seq: number
    part: number
    format: 'f32' | 'i8'
    vector: Uint8Array
  }
  interface Space {
    source: VectorSource
    space: string
    size: number
    rows: number
    vectors: Int8Array
    lengths: Float32Array
    seqs: Int32Array
    parts: Int32Array
    rowsOf: Map<number, number[]>
    free: number[]
  }
  const loaded = new Map<string, Space>()
  let forgetting: NodeJS.Timeout | undefined

  function add(into: Space, { seq, part, format, vector }: Row): void {
    const values = format === 'i8' ? new Int8Array(vector.buffer, vector.byteOffset, vector.byteLength) : new Float32Array(vector.slice().buffer)
    into.size ||= values.length
    if (values.length !== into.size) return
    const row = into.free.pop() ?? into.rows++
    if (row >= into.seqs.length) {
      const room = Math.ceil((row + 1) * roomToGrow)
      const grown = { vectors: new Int8Array(room * into.size), lengths: new Float32Array(room), seqs: new Int32Array(room), parts: new Int32Array(room) }
      grown.vectors.set(into.vectors)
      grown.lengths.set(into.lengths)
      grown.seqs.set(into.seqs)
      grown.parts.set(into.parts)
      Object.assign(into, grown)
    }
    let scale = 1
    if (format === 'f32') {
      let top = 0
      for (const value of values) top = Math.max(top, Math.abs(value))
      scale = top ? largest / top : 1
    }
    let squares = 0
    for (let at = 0, to = row * into.size; at < values.length; at++, to++) {
      into.vectors[to] = Math.round(values[at] * scale)
      squares += into.vectors[to] ** 2
    }
    into.lengths[row] = Math.sqrt(squares) || 1
    into.seqs[row] = seq
    into.parts[row] = part
    const known = into.rowsOf.get(seq)
    if (known) known.push(row)
    else into.rowsOf.set(seq, [row])
  }

  function open(source: VectorSource, space: string): Space {
    const key = `${source}\n${space}`
    const known = loaded.get(key)
    if (known) return known
    const { count } = db.prepare(`SELECT count(*) AS count FROM ${source} WHERE space = ?`).get(space) as { count: number }
    const rows = db.prepare(`SELECT ${columns[source]} WHERE space = ?`).iterate(space) as Iterable<unknown> as Iterable<Row>
    const opened: Space = {
      source, space, size: 0, rows: 0, free: [], rowsOf: new Map(),
      vectors: new Int8Array(0), lengths: new Float32Array(0), seqs: new Int32Array(0), parts: new Int32Array(0)
    }
    for (const row of rows) {
      if (!opened.size) {
        opened.size = row.vector.byteLength / (row.format === 'i8' ? 1 : 4)
        Object.assign(opened, { vectors: new Int8Array(count * opened.size), lengths: new Float32Array(count), seqs: new Int32Array(count), parts: new Int32Array(count) })
      }
      add(opened, row)
    }
    loaded.set(key, opened)
    return opened
  }

  function readAgain(seq: number): void {
    for (const into of loaded.values()) {
      for (const row of into.rowsOf.get(seq) ?? []) {
        into.seqs[row] = -1
        into.free.push(row)
      }
      into.rowsOf.delete(seq)
      const rows = db.prepare(`SELECT ${columns[into.source]} WHERE space = ? AND item_seq = ?`).all(into.space, seq) as unknown as Row[]
      for (const row of rows) add(into, row)
    }
  }

  function answer({ id, source, space, wanted, allowed }: Extract<ScanRequest, { id: number }>): void {
    const { size, vectors, lengths, parts, rowsOf } = open(source, space)
    const found: { seq: number; score: number; part: number }[] = []
    for (const seq of size === wanted.length ? allowed : []) {
      let best = -Infinity
      let part = 0
      for (const row of rowsOf.get(seq) ?? []) {
        let sum = 0
        for (let at = 0, from = row * size; at < size; at++, from++) sum += vectors[from] * wanted[at]
        const score = sum / lengths[row]
        if (score > best) {
          best = score
          part = parts[row]
        }
      }
      if (best > -Infinity) found.push({ seq, score: best, part })
    }
    found.sort((one, other) => other.score - one.score || other.seq - one.seq)
    const reply: ScanAnswer = {
      id,
      seqs: Int32Array.from(found, ({ seq }) => seq),
      scores: Float32Array.from(found, ({ score }) => score),
      parts: Int32Array.from(found, ({ part }) => part)
    }
    parentPort!.postMessage(reply, [reply.seqs.buffer, reply.scores.buffer, reply.parts.buffer] as ArrayBuffer[])
  }

  parentPort!.on('message', (request: ScanRequest) => {
    if ('changed' in request) return readAgain(request.changed)
    answer(request)
    clearTimeout(forgetting)
    forgetting = setTimeout(() => loaded.clear(), forgetAfterMs)
    forgetting.unref()
  })
}
