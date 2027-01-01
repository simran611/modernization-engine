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
  changeSetId?: string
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
  candidateContexts?: CandidateVerificationContext[]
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

// --- Milestone 4: Modernization Impact & Migration Planning Contracts ---

export type ModernizationTargetType =
  'dependency_upgrade' | 'runtime_upgrade' | 'package_replacement'

export interface ModernizationTarget {
  id: string
  type: ModernizationTargetType
  title: string
  description: string
  packageName?: string
  currentVersion: string
  targetVersion: string
  replacementPackage?: string
}

export type ImpactSeverity = 'high' | 'medium' | 'low' | 'unverified'
export type ImpactConfidence = 'confirmed' | 'potential' | 'unverified'

export type ImpactCategory =
  | 'direct_import'
  | 'indirect_dependent'
  | 'manifest_declaration'
  | 'peer_dependency'
  | 'configuration'
  | 'engine_requirement'
  | 'verification_surface'

export interface ImpactItem {
  id: string
  target: string
  category: ImpactCategory
  severity: ImpactSeverity
  confidence: ImpactConfidence
  explanation: string
  evidence: string
  reason: string
  depth: number
  dependencyChain: string[]
  recommendedChecks: string[]
  line?: number
}

export interface ImpactCoverageScope {
  maxDepth: number
  traversalBounded: boolean
  hasDeeperNodesOmitted: boolean
  unresolvedImportsCount: number
  disclaimer: string
}

export interface ImpactAnalysisSummary {
  target: ModernizationTarget
  totalAffectedFiles: number
  directImportCount: number
  indirectDependentCount: number
  coverageScope: ImpactCoverageScope
  severityBreakdown: {
    high: number
    medium: number
    low: number
    unverified: number
  }
  confidenceBreakdown: {
    confirmed: number
    potential: number
    unverified: number
  }
  items: ImpactItem[]
}

export type MigrationStepCategory =
  | 'pre_migration'
  | 'assessment'
  | 'verification_baseline'
  | 'external_execution'
  | 'candidate_verification'
  | 'review'

export interface MigrationStep {
  stepNumber: number
  title: string
  category: MigrationStepCategory
  description: string
  rationale: string
  affectedItems: string[]
  requiredChecks: string[]
  isAutomated: boolean
  guidance: string
  isApplicable?: boolean
}

export interface MigrationPlan {
  id: string
  target: ModernizationTarget
  createdAt: number
  frameworkType: 'general_roadmap_framework'
  completenessNotice: string
  summary: string
  riskAssessment: {
    overallRisk: 'high' | 'medium' | 'low' | 'unverified'
    primaryRisks: string[]
    rationale: string
  }
  steps: MigrationStep[]
  verificationLinkage: {
    baselineChecksToRun: string[]
    candidateChecksToRun: string[]
    verificationRationale: string
  }
}

export interface ModernizationAnalysisResult {
  impact: ImpactAnalysisSummary
  plan: MigrationPlan
}

// --- Milestone 5: Controlled Modernization Contracts ---

export type ChangeOperationType =
  | 'dependency_version_update'
  | 'manifest_dependency_add'
  | 'manifest_dependency_remove'
  | 'text_replacement'

export type ChangeSetStatus =
  'draft' | 'review_required' | 'approved' | 'applied' | 'rejected' | 'failed' | 'rolled_back'

export interface ProposedChange {
  id: string
  operation: ChangeOperationType
  filePath: string
  description: string
  reason: string
  originalContentHash: string
  resultingContentHash: string
  oldText?: string
  newText?: string
  diff?: string
  evidence: string[]
  risk: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNVERIFIED'
  recommendedChecks: string[]
  requiresApproval: true
}

export interface ChangeSet {
  id: string
  projectId: string
  projectName: string
  projectPath: string
  target: ModernizationTarget
  createdAt: number
  status: ChangeSetStatus
  supportStatus: 'supported' | 'unsupported' | 'partially_supported'
  unsupportedReason?: string
  changes: ProposedChange[]
  lockfileNotice?: string
  summary: {
    totalFiles: number
    totalOperations: number
    riskBreakdown: {
      high: number
      medium: number
      low: number
      unverified: number
    }
  }
}

export interface FileChangeRecord {
  filePath: string
  originalHash: string
  resultingHash: string
  originalContent: string
}

export interface RecoveryRecord {
  changeSetId: string
  projectId: string
  projectPath: string
  target: ModernizationTarget
  timestamp: number
  files: FileChangeRecord[]
}

export interface ChangeExecutionResult {
  success: boolean
  changeSetId: string
  status: ChangeSetStatus
  appliedAt?: number
  modifiedFiles: string[]
  error?: string
  staleConflicts?: Array<{
    filePath: string
    expectedHash: string
    currentHash: string
  }>
  restorationPerformed?: boolean
  recoveryRecordId?: string
  candidateStatus: 'READY_FOR_VERIFICATION' | 'MODIFICATION_FAILED' | 'ROLLED_BACK'
  guidance: string
}

export interface RollbackResult {
  success: boolean
  changeSetId: string
  restoredFiles: string[]
  error?: string
  conflictDetails?: {
    filePath: string
    expectedHash: string
    currentHash: string
  }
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
  localGraph?: Record<string, string[]>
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
  getSuggestedModernizationTargets: () => Promise<IPCResponse<ModernizationTarget[]>>
  analyzeModernizationImpact: (
    target: ModernizationTarget
  ) => Promise<IPCResponse<ModernizationAnalysisResult>>
  generateChangeProposal: (target: ModernizationTarget) => Promise<IPCResponse<ChangeSet>>
  applyChangeSet: (
    changeSetId: string,
    userApproved?: boolean
  ) => Promise<IPCResponse<ChangeExecutionResult>>
  rollbackChangeSet: (changeSetId: string) => Promise<IPCResponse<RollbackResult>>
  getActiveChangeSet: () => Promise<IPCResponse<ChangeSet | null>>

  // --- Milestone 6: Candidate Verification & Evidence Methods ---
  getDependencySyncState: (changeSetId?: string) => Promise<IPCResponse<DependencySyncState>>
  runCandidateVerification: (
    request: CandidateVerificationRequest
  ) => Promise<IPCResponse<CandidateVerificationContext>>
  syncDependencies: (request: DependencySyncRequest) => Promise<IPCResponse<DependencySyncResult>>

  // Milestone 7: Modernization Evidence & Audit Trail
  createModernizationRun: (target: ModernizationTarget) => Promise<IPCResponse<ModernizationRun>>
  getActiveModernizationRun: () => Promise<IPCResponse<ModernizationRun | null>>
  getModernizationRun: (runId: string) => Promise<IPCResponse<ModernizationRun | null>>
  listModernizationRuns: () => Promise<IPCResponse<ModernizationRunSummary[]>>
  exportEvidenceReport: (
    runId: string,
    format: 'json' | 'markdown'
  ) => Promise<IPCResponse<EvidenceReportExport>>

  // Milestone 8: Evidence-Grounded Modernization Assistance
  requestAIAssistance: (request: AIRequest) => Promise<IPCResponse<AIRecommendation>>
  getAIAssistanceStatus: () => Promise<IPCResponse<AIAssistanceStatus>>
}

// --- Milestone 6: Candidate Verification & Evidence Contracts ---

export type DependencySyncStatus =
  'synchronized' | 'not_synchronized' | 'unknown' | 'not_required' | 'blocked'

export interface DependencySyncEvidence {
  packageName?: string
  expectedVersion?: string
  installedVersion?: string | null
  lockfileVersion?: string | null
  details: string
  source: string
}

export interface DependencySyncState {
  status: DependencySyncStatus
  packageManager: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'Unknown'
  targetType: ModernizationTargetType
  details: string
  evidence: DependencySyncEvidence[]
  limitations: string[]
  suggestedAction?: string
}

export type CandidateVerificationOutcome =
  | 'no_regression_detected'
  | 'regression_detected'
  | 'improved'
  | 'not_comparable'
  | 'verification_blocked'

export interface CandidateEvidenceItem {
  id: string
  title: string
  observation: string
  whyItMatters: string
  source: string
  limitation?: string
  severity: 'info' | 'warning' | 'error' | 'positive'
}

export interface CandidateCheckExecution {
  check: VerificationCheck
  baseline?: Baseline
  candidateRun?: CandidateRun
  comparison?: ComparisonResult
  outcome: ComparisonStatus | 'blocked'
}

export interface CandidateVerificationContext {
  id: string
  projectId: string
  projectName: string
  projectPath: string
  changeSetId: string
  target: ModernizationTarget
  appliedTimestamp: number
  verifiedTimestamp: number
  dependencySyncState: DependencySyncState
  checksExecuted: CandidateCheckExecution[]
  outcome: CandidateVerificationOutcome
  outcomeReason: string
  evidence: CandidateEvidenceItem[]
  limitations: string[]
}

export interface CandidateVerificationRequest {
  changeSetId: string
  userApproved: boolean
  checkIds?: string[]
}

export interface DependencySyncRequest {
  userApproved: boolean
}

export interface DependencySyncResult {
  success: boolean
  packageManager: string
  output: string
  error?: string
  syncState?: DependencySyncState
}

// --- Milestone 7: Modernization Evidence & Audit Trail Contracts ---

export type ModernizationRunLifecycleStatus =
  | 'planning'
  | 'review_required'
  | 'approved'
  | 'applying'
  | 'applied'
  | 'verification_ready'
  | 'verifying'
  | 'completed'
  | 'blocked'
  | 'failed'
  | 'rolled_back'

export type ModernizationEventType =
  | 'target_selected'
  | 'impact_analyzed'
  | 'changeset_generated'
  | 'changeset_reviewed'
  | 'changeset_approved'
  | 'changeset_applied'
  | 'dependency_state_recorded'
  | 'verification_started'
  | 'verification_completed'
  | 'comparison_completed'
  | 'outcome_recorded'
  | 'rollback_started'
  | 'rollback_completed'

export interface ModernizationEvent {
  id: string
  runId: string
  timestamp: number
  type: ModernizationEventType
  stage: string
  metadata: Record<string, unknown>
  source: string
}

export interface RunIntegrityStatus {
  status: 'valid' | 'warning' | 'tampered'
  hash: string
  warnings: string[]
}

export interface ModernizationRunApprovalState {
  required: boolean
  approved: boolean
  approvedAt?: number
}

export interface ModernizationRunApplicationState {
  applied: boolean
  appliedAt?: number
  modifiedFiles: string[]
  recoveryId?: string
  backupHashes?: Record<string, string>
  divergedFromDisk?: boolean
  divergenceNotes?: string[]
}

export interface BaselineCheckReference {
  checkId: string
  checkName: string
  baselineId: string
  status: VerificationStatus
  exitCode: number | null
  durationMs: number
  outputHash: string
}

export interface ModernizationRunFinalOutcome {
  outcome: CandidateVerificationOutcome | 'rolled_back' | 'in_progress'
  reason: string
  timestamp: number
}

export interface ModernizationRunRollbackInfo {
  rolledBackAt: number
  restoredFiles: string[]
  reason: string
  success: boolean
}

export interface ModernizationRun {
  runId: string
  projectId: string
  projectName: string
  projectPath: string
  createdAt: number
  updatedAt: number
  lifecycleStatus: ModernizationRunLifecycleStatus
  target: ModernizationTarget
  impactAnalysis?: ImpactAnalysisSummary
  changeSet?: ChangeSet
  approvalState: ModernizationRunApprovalState
  applicationState: ModernizationRunApplicationState
  dependencySyncState?: DependencySyncState
  baselineReferences: BaselineCheckReference[]
  candidateVerification?: CandidateVerificationContext
  comparisonResult?: Record<string, ComparisonResult>
  evidence: CandidateEvidenceItem[]
  finalOutcome?: ModernizationRunFinalOutcome
  limitations: string[]
  events: ModernizationEvent[]
  rollbackInfo?: ModernizationRunRollbackInfo
  integrity?: RunIntegrityStatus
}

export interface ModernizationRunSummary {
  runId: string
  projectId: string
  projectName: string
  targetTitle: string
  targetType: ModernizationTargetType
  lifecycleStatus: ModernizationRunLifecycleStatus
  outcome?: string
  createdAt: number
  updatedAt: number
  hasRollback: boolean
}

export interface EvidenceReportExport {
  runId: string
  format: 'json' | 'markdown'
  content: string
  timestamp: number
}

// --- Milestone 8: Evidence-Grounded Modernization Assistance Contracts ---

export type AIRecommendationType =
  'explanation' | 'prioritization' | 'recommendation' | 'summary' | 'verification_explanation'

export interface AIClaim {
  text: string
  evidenceIds: string[]
  supported: boolean
  reason?: string
}

export interface AIValidationSummary {
  valid: boolean
  unsupportedClaimsCount: number
  missingEvidenceIds: string[]
  sanitized: boolean
  disclaimer: string
}

export interface AIRecommendation {
  id: string
  type: AIRecommendationType
  title: string
  summary: string
  claims: AIClaim[]
  recommendation?: string
  confidence: 'high' | 'medium' | 'low'
  evidenceIds: string[]
  limitations: string[]
  generatedAt: string
  provider: string
  model: string
  validation: AIValidationSummary
}

export type AIContextType =
  | 'target_impact'
  | 'compatibility_finding'
  | 'verification_outcome'
  | 'audit_run_summary'
  | 'target_prioritization'

export interface AIContextItem {
  id: string
  category: 'finding' | 'impact' | 'check' | 'sync' | 'evidence' | 'limitation' | 'run'
  title: string
  description: string
  severity?: string
  confidence?: string
  source: string
  details?: Record<string, unknown>
}

export interface AIContext {
  contextType: AIContextType
  projectId: string
  projectName: string
  targetNodeVersion?: string
  target?: ModernizationTarget
  findingId?: string
  changeSetId?: string
  runId?: string
  evidenceItems: AIContextItem[]
  limitations: string[]
  deterministicOutcome?: string
  systemPrompt: string
  untrustedProjectData: string
  sanitizedAt: number
}

export interface AIRequest {
  contextType: AIContextType
  targetId?: string
  findingId?: string
  changeSetId?: string
  runId?: string
  checkId?: string
  userQuestion?: string
}

export interface AIAssistanceStatus {
  available: boolean
  provider: string
  model: string
  isDeterministicMock: boolean
  description: string
}

declare global {
  interface Window {
    api: ModernizationEngineAPI
  }
}
