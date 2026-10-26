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

export interface LanguageStat {
  language: string
  extension: string
  fileCount: number
  percentage: number
}

export interface TestDetails {
  hasTestScript: boolean
  testFilesCount: number
  framework?: string
}

export interface ScanStats {
  totalFilesScanned: number
  totalDirectoriesScanned: number
  scanTruncated: boolean
  truncationReason?: string
}

export interface ProjectSummary {
  name: string
  path: string
  projectType: string
  framework: string
  packageManager: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'Unknown'
  languages: LanguageStat[]
  configFiles: string[]
  hasTests: boolean
  testDetails: TestDetails
  scanStats: ScanStats
}

export interface ProjectSelectionResult {
  canceled: boolean
  project?: ProjectSummary
}

export interface ModernizationEngineAPI {
  getSystemInfo: () => Promise<IPCResponse<AppSystemInfo>>
  ping: () => Promise<IPCResponse<{ message: string; roundtripTimestamp: number }>>
  selectAndInspectProject: () => Promise<IPCResponse<ProjectSelectionResult>>
  reinspectCurrentProject: () => Promise<IPCResponse<ProjectSelectionResult>>
}

declare global {
  interface Window {
    api: ModernizationEngineAPI
  }
}
