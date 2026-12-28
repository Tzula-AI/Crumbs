export interface Random {
  next(): number
  pick<T>(from: readonly T[]): T
  some<T>(from: readonly T[], count: number): T[]
}

export function randomFrom(seed: number): Random {
  let state = (seed * 7919 + 17) % 2147483647
  const next = () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
  const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]
  const some = <T>(from: readonly T[], count: number) => {
    const left = [...from]
    return Array.from({ length: Math.min(count, left.length) }, () => left.splice(Math.floor(next() * left.length), 1)[0])
  }
  return { next, pick, some }
}
