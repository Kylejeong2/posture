import { contextBridge, ipcRenderer } from 'electron'
import type { BlockerStatus, PostureReport, StateUpdate, WidgetView } from '../shared/types'

const api = {
  report(report: PostureReport & { calibrated: boolean }): void {
    ipcRenderer.send('posture:report', report)
  },
  setView(view: WidgetView): void {
    ipcRenderer.send('widget:set-view', view)
  },
  onView(cb: (view: WidgetView) => void): void {
    ipcRenderer.on('widget:view', (_e, view: WidgetView) => cb(view))
  },
  snooze(): void {
    ipcRenderer.send('posture:snooze')
  },
  setTriggerMs(ms: number): void {
    ipcRenderer.send('settings:set-trigger', ms)
  },
  quit(): void {
    ipcRenderer.send('app:quit')
  },
  openAccessibilitySettings(): void {
    ipcRenderer.send('blocker:open-accessibility-settings')
  },
  getBlockerStatus(): Promise<BlockerStatus> {
    return ipcRenderer.invoke('blocker:get-status')
  },
  onState(cb: (update: StateUpdate) => void): void {
    ipcRenderer.on('posture:state', (_e, update: StateUpdate) => cb(update))
  },
  onBlockerStatus(cb: (status: BlockerStatus) => void): void {
    ipcRenderer.on('blocker:status', (_e, status: BlockerStatus) => cb(status))
  }
}

export type PostureApi = typeof api

contextBridge.exposeInMainWorld('posture', api)
