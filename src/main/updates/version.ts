const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?$/

function partsOf(version: string): { numbers: number[]; isPrerelease: boolean } | null {
  const found = VERSION.exec(version)
  return found && { numbers: found.slice(1, 4).map(Number), isPrerelease: found[4] !== undefined }
}

export function isNewer(candidate: string, current: string): boolean {
  const [next, now] = [partsOf(candidate), partsOf(current)]
  if (!next || !now || next.isPrerelease) return false
  const differs = next.numbers.findIndex((number, at) => number !== now.numbers[at])
  return differs < 0 ? now.isPrerelease : next.numbers[differs] > now.numbers[differs]
}
