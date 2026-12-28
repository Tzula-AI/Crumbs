export const updateMethods = ['updateStatus', 'checkForUpdate', 'downloadUpdate', 'cancelUpdate', 'restartToUpdate', 'showUpdate'] as const

export interface UpdateStatus {
  currentVersion: string
  newVersion: string
  state: 'idle' | 'checking' | 'newest' | 'available' | 'downloading' | 'ready' | 'by-hand' | 'installing'
  receivedBytes: number
  totalBytes: number
  advice: string
  problem: string
}

export type UpdatesApi = Record<(typeof updateMethods)[number], () => Promise<UpdateStatus>> & {
  onUpdateChange(cb: (status: UpdateStatus) => void): () => void
}
