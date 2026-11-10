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

// --- Milestone 3: Verification Contracts ---

export type VerificationCheckType = 'typecheck' | 'test' | 'build'
export type VerificationStatus = 'pass' | 'fail' | 'timeout' | 'error'
export type ComparisonStatus =
  | 'preserved'
  | 'regression_detected'
  | 'improved'
  | 'failed'
  | 'changed'
  | 'unavailable'
  | 'not_comparable'

export type OutputMatchStatus =
  'exact_match' | 'normalized_match' | 'output_changed' | 'unavailable'

export interface VerificationCheck {
  id: string
  name: string
  description: string
  type: VerificationCheckType
  commandDisplay: string
  executable: string
  args: string[]
  expectedResult: string
  timeoutMs: number
  requiresApproval: boolean
  safetyNotes: string
  isAvailable: boolean
  availabilityReason?: string
}

export interface VerificationEnvironment {
  nodeVersion: string
  platform: string
  arch: string
  osRelease?: string
}

export interface Baseline {
  id: string
  projectId: string
  projectName: string
  projectPath: string
  timestamp: number
  checkId: string
  checkName: string
  checkType: VerificationCheckType
  commandDisplay: string
  exitCode: number | null
  stdout: string
  stderr: string
  durationMs: number
  outputHash: string
  status: VerificationStatus
  environment: VerificationEnvironment
  isImmutable: boolean
}

export interface CandidateRun {
  id: string
  baselineId: string
  projectId: string
  projectName: string
  projectPath: string
  timestamp: number
  checkId: string
  checkName: string
  checkType: VerificationCheckType
  commandDisplay: string
  exitCode: number | null
  stdout: string
  stderr: string
  durationMs: number
  outputHash: string
  status: VerificationStatus
  environment: VerificationEnvironment
}

export interface ComparisonResult {
  checkId: string
  status: ComparisonStatus
  outputStatus: OutputMatchStatus
  baselineSummary: {
    id: string
    exitCode: number | null
    status: VerificationStatus
    durationMs: number
    timestamp: number
  }
  candidateSummary: {
    id: string
    exitCode: number | null
    status: VerificationStatus
    durationMs: number
    timestamp: number
  }
  exitCodeDiff: {
    baseline: number | null
    candidate: number | null
    changed: boolean
  }
  durationDiffMs: number
  evidence: string[]
  stdoutSnippet?: {
    baseline: string
    candidate: string
  }
  stderrSnippet?: {
    baseline: string
    candidate: string
  }
  suggestedAction: string
  limitations: string[]
}

export interface VerificationHistory {
  baselines: Baseline[]
  candidateRuns: CandidateRun[]
  latestComparisons: Record<string, ComparisonResult>
}

export interface VerificationRunRequest {
  checkId: string
  mode: 'baseline' | 'candidate'
  userApproved: boolean
}

export interface VerificationRunResult {
  mode: 'baseline' | 'candidate'
  record: Baseline | CandidateRun
  comparison?: ComparisonResult
}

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
  getVerificationChecks: () => Promise<IPCResponse<VerificationCheck[]>>
  getVerificationHistory: () => Promise<IPCResponse<VerificationHistory>>
  runVerification: (request: VerificationRunRequest) => Promise<IPCResponse<VerificationRunResult>>
}

declare global {
  interface Window {
    api: ModernizationEngineAPI
  }
}
