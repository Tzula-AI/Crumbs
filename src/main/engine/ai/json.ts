export function parseJsonObject(reply: string): Record<string, unknown> | null {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try {
    return JSON.parse(reply.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    return null
  }
}
