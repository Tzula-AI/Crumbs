export type VectorSource = 'views' | 'embeddings'

export type PartsUse = 'none' | 'apart' | 'equal'

export type ScanRequest =
  | { id: number; source: VectorSource; space: string; wanted: Float32Array; allowed: Int32Array; parts: PartsUse }
  | { changed: number }

export interface ScanAnswer {
  id: number
  seqs: Int32Array
  scores: Float32Array
  partScores: Float32Array
  parts: Int32Array
  typical: number
  count: number
}

export function scan(): void {
  const { parentPort, workerData } = process.getBuiltinModule('node:worker_threads')
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const forgetAfterMs = 5 * 60_000
  const largest = 127
  const mostFound = 1000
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

  function answer({ id, source, space, wanted, allowed, parts: use }: Extract<ScanRequest, { id: number }>): void {
    const { size, vectors, lengths, parts, rowsOf } = open(source, space)
    const best = new Float32Array(allowed.length).fill(-Infinity)
    const whole = new Float32Array(allowed.length).fill(-Infinity)
    const ofPart = new Float32Array(allowed.length).fill(-Infinity)
    const bestPart = new Int32Array(allowed.length)
    const inFours = size - (size % 4)
    let sumOfBest = 0
    let count = 0
    for (let item = 0; size === wanted.length && item < allowed.length; item++) {
      for (const row of rowsOf.get(allowed[item]) ?? []) {
        const isPart = parts[row] > 0 && use !== 'equal'
        if (isPart && use === 'none') continue
        let sum = 0
        const start = row * size
        for (let at = 0; at < inFours; at += 4) {
          const from = start + at
          sum += vectors[from] * wanted[at] + vectors[from + 1] * wanted[at + 1] + vectors[from + 2] * wanted[at + 2] + vectors[from + 3] * wanted[at + 3]
        }
        for (let at = inFours; at < size; at++) sum += vectors[start + at] * wanted[at]
        const score = sum / lengths[row]
        if (!isPart) whole[item] = Math.max(whole[item], score)
        else if (score > ofPart[item]) {
          ofPart[item] = score
          bestPart[item] = parts[row]
        }
      }
      best[item] = Math.max(whole[item], ofPart[item])
      if (best[item] === -Infinity) continue
      sumOfBest += best[item]
      count++
    }
    const least = count > mostFound ? best.slice().sort()[best.length - mostFound] : -Infinity
    const found: number[] = []
    for (let item = 0; item < best.length; item++) if (best[item] > -Infinity && best[item] >= least) found.push(item)
    found.sort((one, other) => best[other] - best[one] || allowed[other] - allowed[one])
    const reply: ScanAnswer = {
      id,
      seqs: Int32Array.from(found, (item) => allowed[item]),
      scores: Float32Array.from(found, (item) => whole[item]),
      partScores: Float32Array.from(found, (item) => ofPart[item]),
      parts: Int32Array.from(found, (item) => bestPart[item]),
      typical: count ? sumOfBest / count : 0,
      count
    }
    parentPort!.postMessage(reply, [reply.seqs.buffer, reply.scores.buffer, reply.partScores.buffer, reply.parts.buffer] as ArrayBuffer[])
  }

  parentPort!.on('message', (request: ScanRequest) => {
    if ('changed' in request) return readAgain(request.changed)
    answer(request)
    clearTimeout(forgetting)
    forgetting = setTimeout(() => loaded.clear(), forgetAfterMs)
    forgetting.unref()
  })
}
