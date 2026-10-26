export interface AppSystemInfo {
  appName: string
  appVersion: string
  platform: string
  arch: string
  electronVersion: string
  chromeVersion: string
  nodeVersion: string
  contextIsolation: boolean
  nodeIntegration: boolean
}

export interface IPCResponse<T = unknown> {
  success: boolean
  data?: T
  error?: string
  timestamp: number
}

export interface ModernizationEngineAPI {
  getSystemInfo: () => Promise<IPCResponse<AppSystemInfo>>
  ping: () => Promise<IPCResponse<{ message: string; roundtripTimestamp: number }>>
}

declare global {
  interface Window {
    api: ModernizationEngineAPI
  }
}
