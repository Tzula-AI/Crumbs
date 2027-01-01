export const dataMethods = [
  'query', 'get', 'similar', 'ask', 'chats', 'chat', 'sendToChat', 'retryChat', 'stopChat', 'undoChatChange', 'renameChat', 'deleteChat', 'mostUsedTags', 'save', 'update', 'moveToBin', 'restoreFromBin', 'retryAi',
  'deleteForever', 'emptyBin', 'agentActivity', 'undoAgentChange', 'addPages', 'styles', 'style', 'createStyle', 'updateStyle', 'deleteStyleKeepingItems', 'addToStyle',
  'removeFromStyle', 'styleSuggestion', 'acceptStyle', 'declineStyle', 'reopenStyle', 'storage',
  'boards', 'board', 'createBoard', 'renameBoard', 'deleteBoardKeepingItems', 'addToBoard', 'removeFromBoard',
  'setPlacements', 'settings', 'updateSettings', 'checkAiConnection', 'findModels',
  'signInToAi', 'cancelAiSignIn', 'signOutOfAi', 'localSearchStatus', 'turnOnLocalSearch', 'turnOffLocalSearch'
] as const

export const markupMethods = ['markup', 'originalPicture', 'saveMarkup', 'replaceCopied', 'startMarking', 'finishMarking', 'closeHideNotice', 'takenOff', 'putBackTaken', 'deleteTaken', 'copyWithComments'] as const

export const connectMethods = [
  'extensionStatus', 'setExtensionOn', 'showExtensionFolder', 'agentConnection', 'setAgentHttpOn', 'makeAgentToken', 'revokeAgentToken'
] as const

export const shellMethods = ['exportBoard', 'screenPermission', 'openScreenPermissionSettings', 'screenshotStatus', 'lookForScreenshots', 'bringInScreenshots', 'stopBringingInScreenshots', 'openFolderPermissionSettings', 'openUrl', 'copyItem', 'openFile', 'showInFolder', 'agentApps', 'isAgentInstalled', 'sendToAgent', 'shortcutProblems', 'setRecordingShortcut', 'saveCopied', 'copiedLink', 'isCopySecret'] as const

export type Reply = { ok: true; value: unknown } | { ok: false; message: string }
