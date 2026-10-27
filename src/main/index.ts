import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { inspectProject, runCompatibilityAnalysis } from './services/projectScanner'

// Explicitly allowed external destinations (HTTPS only)
const ALLOWED_EXTERNAL_HOSTNAMES = new Set([
  'electron-vite.org',
  'www.electron-vite.org',
  'github.com',
  'www.github.com',
  'react.dev',
  'www.react.dev',
  'electronjs.org',
  'www.electronjs.org',
  'vite.dev',
  'www.vite.dev'
])

function isAllowedExternalDestination(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl)
    // Only secure HTTPS protocol is permitted
    if (parsed.protocol !== 'https:') {
      return false
    }
    // Only explicitly allowed domains are permitted
    return ALLOWED_EXTERNAL_HOSTNAMES.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

// Validate that IPC calls originate strictly from our authorized renderer frame
function validateIpcSender(event: Electron.IpcMainInvokeEvent): void {
  const frame = event.senderFrame
  if (!frame) {
    throw new Error('IPC invocation rejected: missing sender frame')
  }

  const senderUrl = frame.url
  const devUrl = process.env['ELECTRON_RENDERER_URL']

  if (is.dev && devUrl) {
    try {
      const devOrigin = new URL(devUrl).origin
      const senderOrigin = new URL(senderUrl).origin
      if (senderOrigin === devOrigin) {
        return
      }
    } catch {
      // Invalid URL format
    }
  } else if (senderUrl.startsWith('file://')) {
    // In production, verify sender matches local renderer file
    const normalized = senderUrl.replace(/\\/g, '/').toLowerCase()
    if (
      normalized.endsWith('/renderer/index.html') ||
      normalized.endsWith('/out/renderer/index.html')
    ) {
      return
    }
  }

  throw new Error(`IPC invocation rejected: unauthorized sender origin (${senderUrl})`)
}

let mainWindow: BrowserWindow | null = null
// Stored active project path in main process memory - never trust arbitrary paths from renderer
let currentSelectedProjectRoot: string | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 740,
    minWidth: 840,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    title: 'Modernization Engine',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: is.dev,
      spellcheck: false
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Deny all permission requests (camera, mic, geolocation, notifications)
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => {
      callback(false)
    }
  )

  // Prevent attaching webviews
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  mainWindow.on('ready-to-show', () => {
    if (mainWindow) {
      mainWindow.show()
    }
  })

  // Prevent opening untrusted windows inside the renderer
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isAllowedExternalDestination(details.url)) {
      shell.openExternal(details.url)
    } else {
      console.warn(
        `[Security] Blocked window.open attempt to unauthorized destination: ${details.url}`
      )
    }
    return { action: 'deny' }
  })

  // Prevent renderer navigation away from application content
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (is.dev && devUrl && url.startsWith(devUrl)) {
      return
    }
    event.preventDefault()
    if (isAllowedExternalDestination(url)) {
      shell.openExternal(url)
    } else {
      console.warn(
        `[Security] Blocked in-app navigation attempt to unauthorized destination: ${url}`
      )
    }
  })

  // Development HMR or production local file loading
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Register restricted IPC handlers with strict sender validation
function registerIpcHandlers(): void {
  ipcMain.handle('app:ping', async (event) => {
    validateIpcSender(event)
    return {
      success: true,
      data: {
        message: 'pong',
        roundtripTimestamp: Date.now()
      },
      timestamp: Date.now()
    }
  })

  ipcMain.handle('app:get-system-info', async (event) => {
    validateIpcSender(event)
    return {
      success: true,
      data: {
        appName: 'Modernization Engine',
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electronVersion: process.versions.electron,
        chromeVersion: process.versions.chrome,
        nodeVersion: process.versions.node,
        contextIsolation: true,
        nodeIntegration: false
      },
      timestamp: Date.now()
    }
  })

  // Safe native directory selection dialog triggered solely from main process
  ipcMain.handle('app:select-project', async (event) => {
    validateIpcSender(event)
    const targetWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow

    try {
      const result = await dialog.showOpenDialog(targetWindow!, {
        title: 'Open Project Directory',
        properties: ['openDirectory', 'dontAddToRecent']
      })

      if (result.canceled || result.filePaths.length === 0) {
        return {
          success: true,
          data: {
            canceled: true
          },
          timestamp: Date.now()
        }
      }

      const selectedPath = result.filePaths[0]
      currentSelectedProjectRoot = selectedPath

      const projectSummary = await inspectProject(selectedPath)
      return {
        success: true,
        data: {
          canceled: false,
          project: projectSummary
        },
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Project inspection error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Re-inspect the currently active project stored in main process memory
  ipcMain.handle('app:reinspect-current-project', async (event) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    try {
      const projectSummary = await inspectProject(currentSelectedProjectRoot)
      return {
        success: true,
        data: {
          canceled: false,
          project: projectSummary
        },
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Project re-inspection error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Analyze or re-analyze compatibility with a specific target Node.js version
  ipcMain.handle('app:analyze-compatibility', async (event, targetNodeVersion?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    // Input validation: ensure targetNodeVersion is a clean version string
    const sanitizedTarget =
      typeof targetNodeVersion === 'string' &&
      /^\d+(\.\d+)?(\.\d+)?$/.test(targetNodeVersion.trim().replace(/^v/, ''))
        ? targetNodeVersion.trim()
        : '20.0.0'

    try {
      const report = await runCompatibilityAnalysis(currentSelectedProjectRoot, sanitizedTarget)
      return {
        success: true,
        data: report,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Compatibility analysis error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.modernizationengine.app')

  // Watch window shortcuts only in development mode
  if (is.dev) {
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })
  }

  registerIpcHandlers()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
