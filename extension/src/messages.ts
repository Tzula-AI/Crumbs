export interface PageCall {
  crumbs: string
  with?: unknown
}

export type CallReply = { ok: true; value: unknown } | { ok: false; message: string }

export const plainMessage = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Something went wrong.')

export function isCall(message: unknown): message is PageCall {
  return typeof message === 'object' && message !== null && 'crumbs' in message && typeof message.crumbs === 'string'
}

export function readReply<T>(reply: unknown): T {
  const answer = reply as CallReply | undefined
  if (!answer) throw new Error('This page can not be read.')
  if (!answer.ok) throw new Error(answer.message)
  return answer.value as T
}

export const askBackground = async <T>(name: string, value?: unknown): Promise<T> =>
  readReply<T>(await chrome.runtime.sendMessage({ crumbs: name, with: value } satisfies PageCall))

export function answerWith(run: () => unknown, reply: (answer: CallReply) => void): void {
  Promise.resolve().then(run).then((value) => reply({ ok: true, value }), (error) => reply({ ok: false, message: plainMessage(error) }))
}
