export interface Shown<T> { key: number; open: boolean; content: T }

export function show<T>(previous: Shown<T> | null, content: T): Shown<T> {
  return { key: (previous?.key ?? 0) + 1, open: true, content }
}

export function close<T>(current: Shown<T> | null, key: number): Shown<T> | null {
  return current && current.key === key && current.open ? { ...current, open: false } : current
}
