export function without<T>(items: readonly T[], isInside: (item: T) => boolean): T[] {
  return items.filter(item => !isInside(item))
}

export function sharedTag(items: readonly { tags: string[] }[]): string {
  const counts = new Map<string, number>()
  for (const { tags } of items) for (const tag of new Set(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  const [tag, count] = [...counts].reduce((best, next) => (next[1] > best[1] ? next : best), ['', 0] as [string, number])
  return count > 1 && count * 2 >= items.length ? tag.charAt(0).toUpperCase() + tag.slice(1) : ''
}

export function unusedName(name: string, taken: readonly string[]): string {
  const known = new Set(taken.map(other => other.toLowerCase()))
  let unused = name
  for (let number = 2; known.has(unused.toLowerCase()); number++) unused = `${name} ${number}`
  return unused
}
