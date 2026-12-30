/** Channel names shared by main (handlers) and preload (bridge). */
export const IPC = {
  appInfo: 'app:info',
  configGet: 'config:get',
  configSetOverride: 'config:setOverride',
  openExternal: 'app:openExternal',
  openPath: 'app:openPath',

  workspacePick: 'workspace:pick',
  workspaceGet: 'workspace:get',

  fsList: 'fs:list',
  fsRead: 'fs:read',
  fsWrite: 'fs:write',
  fsWriteMany: 'fs:writeMany',
  fsDelete: 'fs:delete',

  oplogList: 'oplog:list',
  oplogUndo: 'oplog:undo',

  keysStatus: 'keys:status',
  keysSet: 'keys:set',
  keysDelete: 'keys:delete',

  providerAddCustom: 'provider:addCustom',
  providerRemoveCustom: 'provider:removeCustom',

  chatSend: 'chat:send',
  chatCancel: 'chat:cancel',
  chatEvent: 'chat:event', // main -> renderer push

  historyList: 'history:conversations',
  historyCreate: 'history:create',
  historyRename: 'history:rename',
  historyDelete: 'history:delete',
  historyMessages: 'history:messages',
  historyAddMessage: 'history:addMessage',

  videoRouting: 'video:routing',
  videoGenerate: 'video:generate',
  videoCancel: 'video:cancel',
  videoEvent: 'video:event', // main -> renderer push
  shellRun: 'shell:run',

  autoApproveGet: 'security:getAutoApprove',
  autoApproveSet: 'security:setAutoApprove',

  orchestrationUsage: 'orchestration:usage',
  connectionStatus: 'connection:status',
  connectionChanged: 'connection:changed' // main -> renderer push
} as const
