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

export type FindingSeverity = 'error' | 'warning' | 'info'
export type FindingConfidence = 'confirmed' | 'potential' | 'unverified'

export interface CompatibilityFinding {
  id: string
  ruleId: string
  title: string
  severity: FindingSeverity
  confidence: FindingConfidence
  file?: string
  line?: number
  explanation: string
  evidence: string
  suggestedSteps: string
  limitations?: string
}

export interface DeclaredDependency {
  name: string
  version: string
  category: 'dependency' | 'devDependency' | 'peerDependency' | 'optionalDependency'
}

export interface ExternalImportUsage {
  packageName: string
  importedBy: Array<{ file: string; line: number }>
  isDeclared: boolean
  declarationCategory?: 'dependency' | 'devDependency' | 'peerDependency' | 'optionalDependency'
}

export interface DependencyInventory {
  declaredDependencies: DeclaredDependency[]
  engines: {
    node?: string
    npm?: string
    [key: string]: string | undefined
  }
  packageManager?: string
  lockfileType: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'none'
  moduleType: 'module' | 'commonjs' | 'unspecified'
  externalImports: ExternalImportUsage[]
  unresolvedImports: Array<{ file: string; line: number; specifier: string }>
  cyclicImports: string[][]
  importedBuiltins: Array<{ name: string; count: number; files: string[] }>
  stats: {
    totalFilesParsed: number
    totalImportStatements: number
    totalExternalPackages: number
    totalDeclaredDeps: number
  }
}

export interface CompatibilityReport {
  targetNodeVersion: string
  findings: CompatibilityFinding[]
  summary: {
    totalFindings: number
    errorsCount: number
    warningsCount: number
    infoCount: number
    confirmedCount: number
    potentialCount: number
    unverifiedCount: number
  }
  inventory: DependencyInventory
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
  compatibilityReport?: CompatibilityReport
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
  analyzeCompatibility: (targetNodeVersion?: string) => Promise<IPCResponse<CompatibilityReport>>
}

declare global {
  interface Window {
    api: ModernizationEngineAPI
  }
}
