export const dataMethods = [
  'query', 'get', 'similar', 'ask', 'mostUsedTags', 'save', 'update', 'moveToBin', 'restoreFromBin', 'retryAi',
  'boards', 'board', 'createBoard', 'renameBoard', 'deleteBoardKeepingItems', 'addToBoard', 'removeFromBoard',
  'setPlacements', 'settings', 'updateSettings', 'checkAiConnection',
  'signInToAi', 'cancelAiSignIn', 'signOutOfAi'
] as const

export const shellMethods = ['exportBoard', 'screenPermission', 'openScreenPermissionSettings', 'openUrl', 'copyImage'] as const

export type Reply = { ok: true; value: unknown } | { ok: false; message: string }
