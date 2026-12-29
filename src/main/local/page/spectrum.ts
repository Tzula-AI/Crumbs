export interface MelShape {
  rate: number
  size: number
  hop: number
  bands: number
  from: number
  to: number
}

const quietest = 1e-10

export function loudnessOverTime(samples: Float32Array, shape: MelShape): { data: Float32Array; frames: number } {
  const { size, hop, bands } = shape
  const half = size / 2
  const frames = 1 + Math.floor(samples.length / hop)
  const weights = melWeights(shape)
  const fade = Float64Array.from({ length: size }, (_, at) => 0.5 - 0.5 * Math.cos((2 * Math.PI * at) / size))
  const transform = fourier(size)
  const real = new Float64Array(size)
  const imaginary = new Float64Array(size)
  const data = new Float32Array(frames * bands)
  for (let frame = 0; frame < frames; frame++) {
    for (let at = 0; at < size; at++) real[at] = samples[mirrored(frame * hop - half + at, samples.length)] * fade[at]
    imaginary.fill(0)
    transform(real, imaginary)
    weights.forEach(({ first, values }, band) => {
      let sum = 0
      values.forEach((weight, at) => (sum += weight * (real[first + at] ** 2 + imaginary[first + at] ** 2)))
      data[frame * bands + band] = 10 * Math.log10(Math.max(quietest, sum))
    })
  }
  return { data, frames }
}

function mirrored(at: number, length: number): number {
  if (length === 1) return 0
  const turn = 2 * (length - 1)
  const place = ((at % turn) + turn) % turn
  return place < length ? place : turn - place
}

function fourier(size: number): (real: Float64Array, imaginary: Float64Array) => void {
  const bits = Math.log2(size)
  const places = Uint32Array.from({ length: size }, (_, at) => {
    let reversed = 0
    for (let bit = 0; bit < bits; bit++) reversed |= ((at >> bit) & 1) << (bits - 1 - bit)
    return reversed
  })
  const cosines = Float64Array.from({ length: size / 2 }, (_, at) => Math.cos((2 * Math.PI * at) / size))
  const sines = Float64Array.from({ length: size / 2 }, (_, at) => Math.sin((2 * Math.PI * at) / size))
  return (real, imaginary) => {
    places.forEach((to, from) => {
      if (to <= from) return
      ;[real[from], real[to]] = [real[to], real[from]]
      ;[imaginary[from], imaginary[to]] = [imaginary[to], imaginary[from]]
    })
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half)
      for (let start = 0; start < size; start += 2 * half) {
        for (let at = 0; at < half; at++) {
          const one = start + at
          const other = one + half
          const x = real[other] * cosines[at * step] + imaginary[other] * sines[at * step]
          const y = imaginary[other] * cosines[at * step] - real[other] * sines[at * step]
          real[other] = real[one] - x
          imaginary[other] = imaginary[one] - y
          real[one] += x
          imaginary[one] += y
        }
      }
    }
  }
}

function melWeights({ rate, size, bands, from, to }: MelShape): { first: number; values: Float64Array }[] {
  const lowest = melOf(from)
  const points = Array.from({ length: bands + 2 }, (_, at) => hertzOf(lowest + ((melOf(to) - lowest) * at) / (bands + 1)))
  const hertzPerBin = rate / size
  return Array.from({ length: bands }, (_, band) => {
    const [left, top, right] = points.slice(band, band + 3)
    const first = Math.ceil(left / hertzPerBin)
    const last = Math.floor(right / hertzPerBin)
    const values = Float64Array.from({ length: Math.max(0, last - first + 1) }, (_, at) => {
      const hertz = (first + at) * hertzPerBin
      return (Math.max(0, Math.min((hertz - left) / (top - left), (right - hertz) / (right - top))) * 2) / (right - left)
    })
    return { first, values }
  })
}

const melOf = (hertz: number) => (hertz < 1000 ? (hertz * 3) / 200 : 15 + (Math.log(hertz / 1000) * 27) / Math.log(6.4))
const hertzOf = (mel: number) => (mel < 15 ? (mel * 200) / 3 : 1000 * Math.exp((Math.log(6.4) / 27) * (mel - 15)))
