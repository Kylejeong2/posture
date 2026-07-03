import { app, BrowserWindow, ipcMain, screen, systemPreferences, shell } from 'electron'
import { join } from 'node:path'
import { PostureStateMachine } from './state'
import { KeyBlocker } from './keyblocker'
import type { PostureReport, StateUpdate, WidgetView } from '../shared/types'

const WIDGET_SIZES: Record<Exclude<WidgetView, 'fullscreen'>, { width: number; height: number }> = {
  small: { width: 300, height: 340 },
  large: { width: 520, height: 560 }
}

let widgetWindow: BrowserWindow | null = null
let overlayWindows: BrowserWindow[] = []
let widgetView: WidgetView = 'small'
let locked = false
let previewing = false

function loadPage(win: BrowserWindow, page: 'widget' | 'overlay'): void {
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/${page}.html`)
  } else {
    win.loadFile(join(import.meta.dirname, `../renderer/${page}.html`))
  }
}

function createWidgetWindow(): void {
  const { workArea } = screen.getPrimaryDisplay()
  const { width, height } = WIDGET_SIZES.small
  widgetWindow = new BrowserWindow({
    width,
    height,
    x: workArea.x + workArea.width - width - 16,
    y: workArea.y + workArea.height - height - 16,
    frame: false,
    resizable: true,
    fullscreenable: false,
    hasShadow: true,
    roundedCorners: false,
    transparent: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      sandbox: false
    }
  })
  widgetWindow.setAlwaysOnTop(true, 'floating')
  widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  widgetWindow.webContents.on('console-message', (_e, _level, message) => {
    console.log('[widget]', message)
  })
  loadPage(widgetWindow, 'widget')
  widgetWindow.on('closed', () => {
    widgetWindow = null
    app.quit()
  })
}

function setWidgetView(view: WidgetView): void {
  if (!widgetWindow) return
  const wasFullscreen = widgetView === 'fullscreen'
  widgetView = view
  if (view === 'fullscreen') {
    widgetWindow.setSimpleFullScreen(true)
  } else {
    if (wasFullscreen) widgetWindow.setSimpleFullScreen(false)
    const { width, height } = WIDGET_SIZES[view]
    const current = widgetWindow.getBounds()
    const { workArea } = screen.getDisplayMatching(current)
    // Grow from the bottom-right corner so the widget stays anchored
    widgetWindow.setBounds({
      x: Math.max(workArea.x, current.x + current.width - width),
      y: Math.max(workArea.y, current.y + current.height - height),
      width,
      height
    })
  }
  widgetWindow.webContents.send('widget:view', view)
}

function createOverlayWindows(): void {
  for (const win of overlayWindows) {
    if (!win.isDestroyed()) win.destroy()
  }
  overlayWindows = screen.getAllDisplays().map((display) => {
    const win = new BrowserWindow({
      ...display.bounds,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.mjs'),
        sandbox: false
      }
    })
    // screen-saver level sits above the menu bar and the Dock: full takeover
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    loadPage(win, 'overlay')
    return win
  })
  if (locked) showOverlays()
}

function showOverlays(): void {
  const displays = screen.getAllDisplays()
  overlayWindows.forEach((win, i) => {
    if (win.isDestroyed()) return
    if (displays[i]) win.setBounds(displays[i].bounds)
    if (!win.isVisible()) win.show()
  })
  // Focus the primary overlay so stray keystrokes land on it, not your editor
  overlayWindows[0]?.focus()
}

function hideOverlays(): void {
  for (const win of overlayWindows) {
    if (!win.isDestroyed() && win.isVisible()) win.hide()
  }
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of [widgetWindow, ...overlayWindows]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

app.whenReady().then(async () => {
  console.log('[posture] app ready, camera access:', systemPreferences.getMediaAccessStatus('camera'))
  if (systemPreferences.getMediaAccessStatus('camera') !== 'granted') {
    systemPreferences.askForMediaAccess('camera')
  }

  const keyBlocker = new KeyBlocker((status) => broadcast('blocker:status', status))

  const machine = new PostureStateMachine((update: StateUpdate) => {
    locked = update.state === 'locked'
    if (locked) {
      keyBlocker.block()
      showOverlays()
    } else {
      keyBlocker.unblock()
      if (!previewing) hideOverlays()
    }
    broadcast('posture:state', update)
  })

  ipcMain.on('posture:report', (_e, report: PostureReport & { calibrated: boolean }) => {
    machine.report(report)
  })
  ipcMain.on('posture:snooze', () => machine.snooze())
  ipcMain.on('settings:set-trigger', (_e, ms: number) => {
    if (typeof ms === 'number' && Number.isFinite(ms)) machine.setBadTriggerMs(ms)
  })
  ipcMain.on('widget:set-view', (_e, view: WidgetView) => setWidgetView(view))
  ipcMain.handle('blocker:get-status', () => keyBlocker.getStatus())
  ipcMain.on('blocker:open-accessibility-settings', () => {
    shell.openExternal(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
    )
  })
  ipcMain.on('app:quit', () => app.quit())

  createWidgetWindow()
  createOverlayWindows()
  keyBlocker.start()

  screen.on('display-added', createOverlayWindows)
  screen.on('display-removed', createOverlayWindows)

  // Preview the lock screen without slouching: kill -USR2 <pid>
  process.on('SIGUSR2', () => {
    previewing = !previewing
    if (previewing) showOverlays()
    else if (!locked) hideOverlays()
  })

  app.on('before-quit', () => {
    machine.dispose()
    keyBlocker.dispose()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
