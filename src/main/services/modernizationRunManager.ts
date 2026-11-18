import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import * as crypto from 'crypto'
import { createRequire } from 'module'
import type {
  ModernizationRun,
  ModernizationEvent,
  ModernizationEventType,
  ModernizationRunSummary,
  ModernizationTarget,
  ImpactAnalysisSummary,
  ChangeSet,
  ChangeExecutionResult,
  RollbackResult,
  DependencySyncState,
  CandidateVerificationContext,
  RunIntegrityStatus,
  EvidenceReportExport
} from '../../preload/index.d'
import { loadHistory } from './verificationStorage.ts'

const req = createRequire(import.meta.url)

function getElectronApp(): { getPath(name: string): string } | null {
  try {
    const electron = req('electron')
    return electron && typeof electron.app?.getPath === 'function' ? electron.app : null
  } catch {
    return null
  }
}

let customAuditDir: string | null = null

/**
 * Sets a custom audit storage directory (primarily used for unit testing).
 */
export function setCustomAuditDirectory(dir: string | null): void {
  customAuditDir = dir
}

/**
 * Returns the base directory used for audit and run history storage.
 * Under no circumstances does this touch the scanned project directory.
 */
export function getAuditDirectory(): string {
  if (customAuditDir) {
    return customAuditDir
  }

  try {
    const electronApp = getElectronApp()
    if (electronApp && typeof electronApp.getPath === 'function') {
      return path.join(electronApp.getPath('userData'), 'modernization-audit')
    }
  } catch {
    // Headless or test environment fallback
  }

  return path.join(os.tmpdir(), 'modernization-engine', 'modernization-audit')
}

/**
 * Computes a stable, canonical project identifier derived from the absolute project root.
 * Ensures strict isolation so records from Project A never leak into Project B.
 */
export function computeProjectId(projectPath: string): string {
  const normalized = path.resolve(projectPath).toLowerCase()
  const hash = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16)
  const safeName = path.basename(normalized).replace(/[^a-zA-Z0-9_-]/g, '_')
  return `${safeName}_${hash}`
}

function getProjectAuditDirectory(projectPath: string): string {
  const projectId = computeProjectId(projectPath)
  return path.join(getAuditDirectory(), projectId)
}

function getRunFilePath(projectPath: string, runId: string): string {
  const safeRunId = runId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(getProjectAuditDirectory(projectPath), `${safeRunId}.run.json`)
}

// In-memory active runs mapped by projectId
const activeRunsByProject = new Map<string, ModernizationRun>()

export function getActiveRun(projectPath: string): ModernizationRun | null {
  const projectId = computeProjectId(projectPath)
  return activeRunsByProject.get(projectId) || null
}

export function setActiveRun(projectPath: string, run: ModernizationRun | null): void {
  const projectId = computeProjectId(projectPath)
  if (run) {
    activeRunsByProject.set(projectId, run)
  } else {
    activeRunsByProject.delete(projectId)
  }
}

export function clearActiveRuns(): void {
  activeRunsByProject.clear()
}

/**
 * Computes deterministic SHA-256 content digest for run integrity.
 */
export function computeRunIntegrityHash(run: ModernizationRun): string {
  const payload = {
    runId: run.runId,
    projectId: run.projectId,
    createdAt: run.createdAt,
    target: {
      id: run.target.id,
      title: run.target.title,
      type: run.target.type,
      currentVersion: run.target.currentVersion,
      targetVersion: run.target.targetVersion,
      packageName: run.target.packageName
    },
    eventCount: run.events.length,
    eventDigest: run.events.map((e) => `${e.id}:${e.type}:${e.timestamp}`).join('|'),
    appliedFiles: run.applicationState.modifiedFiles,
    lifecycleStatus: run.lifecycleStatus,
    finalOutcome: run.finalOutcome?.outcome
  }

  return crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex')
}

/**
 * Validates the cryptographic and temporal integrity of a ModernizationRun.
 */
export function verifyRunIntegrity(run: ModernizationRun): RunIntegrityStatus {
  const warnings: string[] = []

  // 1. Verify chronological monotonicity of events
  for (let i = 1; i < run.events.length; i++) {
    if (run.events[i].timestamp < run.events[i - 1].timestamp) {
      warnings.push(
        `Event sequence violation: event #${i} (${run.events[i].type}) has an earlier timestamp than event #${i - 1} (${run.events[i - 1].type}).`
      )
    }
  }

  // 2. Verify unique event IDs
  const seenEventIds = new Set<string>()
  for (const e of run.events) {
    if (seenEventIds.has(e.id)) {
      warnings.push(`Duplicate event ID detected: ${e.id}`)
    }
    seenEventIds.add(e.id)
  }

  // 3. Verify hash against recorded integrity hash if present
  const expectedHash = computeRunIntegrityHash(run)
  if (run.integrity && run.integrity.hash) {
    if (run.integrity.hash !== expectedHash) {
      warnings.push(
        `Integrity checksum mismatch: recorded hash (${run.integrity.hash.slice(0, 10)}...) does not match computed hash (${expectedHash.slice(0, 10)}...). Record may have been modified externally.`
      )
      return {
        status: 'tampered',
        hash: expectedHash,
        warnings
      }
    }
  }

  return {
    status: warnings.length > 0 ? 'warning' : 'valid',
    hash: expectedHash,
    warnings
  }
}

/**
 * Appends an immutable lifecycle event to a ModernizationRun.
 */
export function appendLifecycleEvent(
  run: ModernizationRun,
  type: ModernizationEventType,
  stage: string,
  metadata: Record<string, unknown> = {},
  source = 'modernization-engine'
): ModernizationEvent {
  const event: ModernizationEvent = {
    id: `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    runId: run.runId,
    timestamp: Date.now(),
    type,
    stage,
    metadata,
    source
  }

  run.events.push(event)
  run.updatedAt = event.timestamp
  return event
}

/**
 * Persists a ModernizationRun record to isolated application storage outside the project repo.
 */
export async function persistModernizationRun(
  projectPath: string,
  run: ModernizationRun
): Promise<void> {
  const dir = getProjectAuditDirectory(projectPath)
  await fs.promises.mkdir(dir, { recursive: true })

  // Update integrity status before writing
  run.integrity = {
    status: 'valid',
    hash: computeRunIntegrityHash(run),
    warnings: []
  }

  const filePath = getRunFilePath(projectPath, run.runId)
  await fs.promises.writeFile(filePath, JSON.stringify(run, null, 2) + '\n', 'utf8')
  setActiveRun(projectPath, run)
}

/**
 * Initializes a new ModernizationRun for a selected modernization target.
 */
export async function createModernizationRun(
  projectRoot: string,
  target: ModernizationTarget,
  impactAnalysis?: ImpactAnalysisSummary
): Promise<ModernizationRun> {
  const projectId = computeProjectId(projectRoot)
  const projectName = path.basename(path.resolve(projectRoot))
  const createdAt = Date.now()
  const runId = `run_${createdAt}_${crypto.randomBytes(4).toString('hex')}`

  // Retrieve current baseline references to establish the starting ground truth
  const history = await loadHistory(projectRoot)
  const baselineReferences = history.baselines.map((b) => ({
    checkId: b.checkId,
    checkName: b.checkName,
    baselineId: b.id,
    status: b.status,
    exitCode: b.exitCode,
    durationMs: b.durationMs,
    outputHash: b.outputHash
  }))

  const run: ModernizationRun = {
    runId,
    projectId,
    projectName,
    projectPath: path.resolve(projectRoot),
    createdAt,
    updatedAt: createdAt,
    lifecycleStatus: 'planning',
    target,
    impactAnalysis,
    approvalState: {
      required: true,
      approved: false
    },
    applicationState: {
      applied: false,
      modifiedFiles: []
    },
    baselineReferences,
    evidence: [],
    limitations: [
      'Verification scope is bounded by available project checks and test suites.',
      'Passing verification checks establish observed non-regression, not universal code correctness.'
    ],
    events: []
  }

  // Record initial lifecycle events
  appendLifecycleEvent(run, 'target_selected', 'Target Selection', {
    targetId: target.id,
    targetType: target.type,
    targetVersion: target.targetVersion
  })

  if (impactAnalysis) {
    appendLifecycleEvent(run, 'impact_analyzed', 'Impact Analysis', {
      totalAffectedFiles: impactAnalysis.totalAffectedFiles,
      directImportCount: impactAnalysis.directImportCount,
      indirectDependentCount: impactAnalysis.indirectDependentCount
    })
  }

  await persistModernizationRun(projectRoot, run)
  return run
}

/**
 * Updates run when a ChangeSet is proposed.
 */
export async function recordChangeSetGenerated(
  projectRoot: string,
  runId: string,
  changeSet: ChangeSet
): Promise<ModernizationRun> {
  const run = await getModernizationRun(projectRoot, runId)
  if (!run) {
    throw new Error(`ModernizationRun "${runId}" not found for project.`)
  }

  run.changeSet = changeSet
  run.lifecycleStatus = 'review_required'
  run.approvalState = {
    required: true,
    approved: false
  }

  appendLifecycleEvent(run, 'changeset_generated', 'Change Proposal', {
    changeSetId: changeSet.id,
    operationsCount: changeSet.changes.length,
    files: changeSet.changes.map((c) => c.filePath)
  })

  await persistModernizationRun(projectRoot, run)
  return run
}

/**
 * Records explicit user approval of the ChangeSet.
 */
export async function recordChangeSetApproved(
  projectRoot: string,
  runId: string
): Promise<ModernizationRun> {
  const run = await getModernizationRun(projectRoot, runId)
  if (!run) {
    throw new Error(`ModernizationRun "${runId}" not found for project.`)
  }

  run.lifecycleStatus = 'approved'
  run.approvalState = {
    required: true,
    approved: true,
    approvedAt: Date.now()
  }

  appendLifecycleEvent(run, 'changeset_approved', 'User Review & Approval', {
    approvedAt: run.approvalState.approvedAt
  })

  await persistModernizationRun(projectRoot, run)
  return run
}

/**
 * Records application of the ChangeSet.
 */
export async function recordChangeSetApplied(
  projectRoot: string,
  runId: string,
  applyResult: ChangeExecutionResult,
  recoveryId?: string
): Promise<ModernizationRun> {
  const run = await getModernizationRun(projectRoot, runId)
  if (!run) {
    throw new Error(`ModernizationRun "${runId}" not found for project.`)
  }

  if (applyResult.success) {
    run.lifecycleStatus = 'applied'
    const backupHashes: Record<string, string> = {}
    if (run.changeSet) {
      for (const ch of run.changeSet.changes) {
        backupHashes[ch.filePath] = ch.originalContentHash
      }
    }

    run.applicationState = {
      applied: true,
      appliedAt: applyResult.appliedAt || Date.now(),
      modifiedFiles: applyResult.modifiedFiles,
      recoveryId: recoveryId || applyResult.recoveryRecordId || applyResult.changeSetId,
      backupHashes
    }

    appendLifecycleEvent(run, 'changeset_applied', 'Controlled Application', {
      success: true,
      modifiedFiles: applyResult.modifiedFiles,
      recoveryId: run.applicationState.recoveryId
    })

    // Record observed file change evidence
    if (run.changeSet) {
      for (const ch of run.changeSet.changes) {
        run.evidence.push({
          id: `ev_file_${ch.filePath.replace(/[^a-zA-Z0-9]/g, '_')}`,
          title: `File Modified: ${ch.filePath}`,
          observation: `SHA-256 before: ${ch.originalContentHash.slice(0, 16)}... | SHA-256 after: ${ch.resultingContentHash.slice(0, 16)}...`,
          whyItMatters:
            'Ensures exact, deterministic content transformation with recorded cryptographic hashes for recovery.',
          source: 'Controlled Change Executor',
          severity: 'info'
        })
      }
    }
  } else {
    run.lifecycleStatus = 'failed'
    appendLifecycleEvent(run, 'changeset_applied', 'Controlled Application', {
      success: false,
      error: applyResult.error
    })
  }

  await persistModernizationRun(projectRoot, run)
  return run
}

/**
 * Records observed dependency synchronization state.
 */
export async function recordDependencySyncState(
  projectRoot: string,
  runId: string,
  syncState: DependencySyncState
): Promise<ModernizationRun> {
  const run = await getModernizationRun(projectRoot, runId)
  if (!run) {
    throw new Error(`ModernizationRun "${runId}" not found for project.`)
  }

  run.dependencySyncState = syncState

  appendLifecycleEvent(run, 'dependency_state_recorded', 'Dependency Synchronization', {
    status: syncState.status,
    packageManager: syncState.packageManager,
    evidenceCount: syncState.evidence.length
  })

  // Append dependency sync evidence
  for (const ev of syncState.evidence) {
    const evId = `ev_dep_${ev.source}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`
    run.evidence.push({
      id: evId,
      title: `Dependency State: ${ev.source}`,
      observation: ev.details,
      whyItMatters:
        syncState.status === 'synchronized'
          ? 'Installed node_modules packages match the modernized target.'
          : 'Candidate verification results may reflect stale dependencies if synchronization is incomplete.',
      source: ev.source,
      severity:
        syncState.status === 'synchronized' || syncState.status === 'not_required'
          ? 'positive'
          : syncState.status === 'not_synchronized'
            ? 'warning'
            : 'info'
    })
  }

  for (const lim of syncState.limitations) {
    if (!run.limitations.includes(lim)) {
      run.limitations.push(lim)
    }
  }

  await persistModernizationRun(projectRoot, run)
  return run
}

/**
 * Records candidate verification results and baseline comparisons.
 */
export async function recordCandidateVerification(
  projectRoot: string,
  runId: string,
  context: CandidateVerificationContext
): Promise<ModernizationRun> {
  const run = await getModernizationRun(projectRoot, runId)
  if (!run) {
    throw new Error(`ModernizationRun "${runId}" not found for project.`)
  }

  run.candidateVerification = context
  run.dependencySyncState = context.dependencySyncState

  appendLifecycleEvent(run, 'verification_started', 'Candidate Verification', {
    checksCount: context.checksExecuted.length,
    changeSetId: context.changeSetId
  })

  appendLifecycleEvent(run, 'verification_completed', 'Candidate Verification', {
    outcome: context.outcome,
    checksExecuted: context.checksExecuted.map((c) => ({
      checkId: c.check.id,
      outcome: c.outcome
    }))
  })

  // Map latest comparisons
  const comparisons: Record<string, import('../../preload/index.d').ComparisonResult> = {}
  for (const ce of context.checksExecuted) {
    if (ce.comparison) {
      comparisons[ce.check.id] = ce.comparison
    }
  }
  run.comparisonResult = comparisons

  appendLifecycleEvent(run, 'comparison_completed', 'Baseline Comparison', {
    comparisonsCount: Object.keys(comparisons).length
  })

  // Merge evidence without duplicate titles
  for (const ev of context.evidence) {
    if (!run.evidence.some((e) => e.title === ev.title && e.observation === ev.observation)) {
      run.evidence.push(ev)
    }
  }

  for (const lim of context.limitations) {
    if (!run.limitations.includes(lim)) {
      run.limitations.push(lim)
    }
  }

  // Update final outcome
  run.finalOutcome = {
    outcome: context.outcome,
    reason: context.outcomeReason,
    timestamp: context.verifiedTimestamp
  }

  run.lifecycleStatus = context.outcome === 'verification_blocked' ? 'blocked' : 'completed'

  appendLifecycleEvent(run, 'outcome_recorded', 'Outcome Decision', {
    outcome: context.outcome,
    reason: context.outcomeReason
  })

  await persistModernizationRun(projectRoot, run)
  return run
}

/**
 * Records rollback of the applied ChangeSet.
 * Preserves all prior evidence while setting lifecycleStatus to 'rolled_back'.
 */
export async function recordRollback(
  projectRoot: string,
  runId: string,
  rollbackResult: RollbackResult,
  reason = 'User initiated safe rollback'
): Promise<ModernizationRun> {
  const run = await getModernizationRun(projectRoot, runId)
  if (!run) {
    throw new Error(`ModernizationRun "${runId}" not found for project.`)
  }

  appendLifecycleEvent(run, 'rollback_started', 'Rollback Execution', {
    reason
  })

  if (rollbackResult.success) {
    run.lifecycleStatus = 'rolled_back'
    run.rollbackInfo = {
      rolledBackAt: Date.now(),
      restoredFiles: rollbackResult.restoredFiles,
      reason,
      success: true
    }

    run.finalOutcome = {
      outcome: 'rolled_back',
      reason: 'ChangeSet was rolled back to pre-modernization state using recovery records.',
      timestamp: Date.now()
    }

    appendLifecycleEvent(run, 'rollback_completed', 'Rollback Execution', {
      success: true,
      restoredFiles: rollbackResult.restoredFiles
    })

    run.evidence.push({
      id: `ev_rollback_${Date.now()}`,
      title: 'Rollback Completed',
      observation: `Restored ${rollbackResult.restoredFiles.length} file(s) to exact pre-modernization content: ${rollbackResult.restoredFiles.join(', ')}`,
      whyItMatters: 'Confirms that project filesystem was safely returned to its baseline state.',
      source: 'Rollback Manager',
      severity: 'positive'
    })
  } else {
    appendLifecycleEvent(run, 'rollback_completed', 'Rollback Execution', {
      success: false,
      error: rollbackResult.error
    })
  }

  await persistModernizationRun(projectRoot, run)
  return run
}

/**
 * Reopens and inspects a historical ModernizationRun record.
 * STRICTLY READ-ONLY: Never executes tests, scripts, builds, or package managers.
 */
export async function getModernizationRun(
  projectPath: string,
  runId: string
): Promise<ModernizationRun | null> {
  const filePath = getRunFilePath(projectPath, runId)

  try {
    const raw = await fs.promises.readFile(filePath, 'utf8')
    const run = JSON.parse(raw) as ModernizationRun

    // Verify integrity of stored JSON
    run.integrity = verifyRunIntegrity(run)

    // Non-destructive disk check: verify whether files on disk have since diverged
    if (run.applicationState.applied && run.applicationState.modifiedFiles.length > 0) {
      const divergenceNotes: string[] = []
      for (const relPath of run.applicationState.modifiedFiles) {
        const fullPath = path.join(projectPath, relPath)
        try {
          if (fs.existsSync(fullPath)) {
            const content = await fs.promises.readFile(fullPath, 'utf8')
            const currentHash = crypto.createHash('sha256').update(content, 'utf8').digest('hex')

            // Look up resulting hash from changeset
            const proposedChange = run.changeSet?.changes.find((c) => c.filePath === relPath)
            if (
              proposedChange &&
              proposedChange.resultingContentHash &&
              currentHash !== proposedChange.resultingContentHash
            ) {
              divergenceNotes.push(
                `File "${relPath}" on disk currently differs from the applied modernization state.`
              )
            }
          } else {
            divergenceNotes.push(`File "${relPath}" is currently missing from disk.`)
          }
        } catch {
          // Ignore read errors in read-only check
        }
      }

      if (divergenceNotes.length > 0) {
        run.applicationState.divergedFromDisk = true
        run.applicationState.divergenceNotes = divergenceNotes
      }
    }

    return run
  } catch (err: unknown) {
    const isEnoent =
      err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'ENOENT'
    if (!isEnoent) {
      console.warn(
        `[ModernizationRunManager] Corrupted or unreadable run record at ${filePath}:`,
        err
      )
    }
    return null
  }
}

/**
 * Lists all modernization runs associated with the given project.
 * Completely isolated to this project's audit partition.
 */
export async function listModernizationRuns(
  projectPath: string
): Promise<ModernizationRunSummary[]> {
  const dir = getProjectAuditDirectory(projectPath)

  try {
    if (!fs.existsSync(dir)) {
      return []
    }

    const files = await fs.promises.readdir(dir)
    const runFiles = files.filter((f) => f.endsWith('.run.json'))
    const summaries: ModernizationRunSummary[] = []

    for (const file of runFiles) {
      try {
        const raw = await fs.promises.readFile(path.join(dir, file), 'utf8')
        const run = JSON.parse(raw) as Partial<ModernizationRun>
        if (run && run.runId && run.target) {
          summaries.push({
            runId: run.runId,
            projectId: run.projectId || computeProjectId(projectPath),
            projectName: run.projectName || path.basename(projectPath),
            targetTitle: run.target.title,
            targetType: run.target.type,
            lifecycleStatus: run.lifecycleStatus || 'planning',
            outcome: run.finalOutcome?.outcome,
            createdAt: run.createdAt || 0,
            updatedAt: run.updatedAt || 0,
            hasRollback: run.lifecycleStatus === 'rolled_back' || Boolean(run.rollbackInfo)
          })
        }
      } catch (err) {
        console.warn(`[ModernizationRunManager] Skipping malformed run file ${file}:`, err)
      }
    }

    return summaries.sort((a, b) => b.createdAt - a.createdAt)
  } catch {
    return []
  }
}

/**
 * Generates an exportable human-readable Markdown Modernization Evidence Report.
 * Strict adherence to evidence-based wording: NO claims of "guaranteed safe" or "zero risk".
 */
export function generateEvidenceReportMarkdown(run: ModernizationRun): string {
  const lines: string[] = []

  lines.push(`# Modernization Evidence Report`)
  lines.push(``)
  lines.push(`**Project:** \`${run.projectName}\`  `)
  lines.push(`**Project ID:** \`${run.projectId}\`  `)
  lines.push(`**Run ID:** \`${run.runId}\`  `)
  lines.push(`**Target:** ${run.target.title} (\`${run.target.targetVersion}\`)  `)
  lines.push(`**Created:** ${new Date(run.createdAt).toISOString()}  `)
  lines.push(`**Lifecycle Status:** \`${run.lifecycleStatus.toUpperCase()}\`  `)
  if (run.integrity) {
    lines.push(
      `**Integrity Status:** \`${run.integrity.status.toUpperCase()}\` (Fingerprint: \`${run.integrity.hash.slice(0, 16)}...\`)  `
    )
    if (run.integrity.warnings.length > 0) {
      lines.push(`> ⚠️ **Integrity Notice:** ${run.integrity.warnings.join('; ')}`)
    }
  }
  if (run.applicationState.divergedFromDisk) {
    lines.push(
      `> ℹ️ **Historical Note:** The project on disk has diverged from the state observed during this run. Results reflect previous observations.`
    )
  }
  lines.push(``)
  lines.push(`---`)
  lines.push(``)

  // 1. Why Modernization Was Proposed
  lines.push(`## 1. Why Modernization Was Proposed`)
  lines.push(``)
  lines.push(`- **Target Type:** \`${run.target.type}\``)
  if (run.target.packageName) {
    lines.push(`- **Target Package:** \`${run.target.packageName}\``)
  }
  lines.push(`- **Current Version:** \`${run.target.currentVersion}\``)
  lines.push(`- **Target Version:** \`${run.target.targetVersion}\``)
  if (run.target.description) {
    lines.push(`- **Description:** ${run.target.description}`)
  }
  lines.push(``)

  if (run.impactAnalysis) {
    lines.push(`### Impact Analysis Summary`)
    lines.push(``)
    lines.push(`- **Total Affected Files:** ${run.impactAnalysis.totalAffectedFiles}`)
    lines.push(`- **Direct Imports:** ${run.impactAnalysis.directImportCount}`)
    lines.push(`- **Indirect Dependents:** ${run.impactAnalysis.indirectDependentCount}`)
    lines.push(`- **Traversal Bounded:** ${run.impactAnalysis.coverageScope.traversalBounded}`)
    lines.push(``)
    if (run.impactAnalysis.items.length > 0) {
      lines.push(`| Category | Target | Severity | Confidence | Explanation |`)
      lines.push(`|---|---|---|---|---|`)
      for (const item of run.impactAnalysis.items.slice(0, 10)) {
        lines.push(
          `| ${item.category} | \`${item.target}\` | \`${item.severity}\` | \`${item.confidence}\` | ${item.explanation} |`
        )
      }
      if (run.impactAnalysis.items.length > 10) {
        lines.push(
          `*...and ${run.impactAnalysis.items.length - 10} additional impact items documented in full record.*`
        )
      }
      lines.push(``)
    }
  }

  // 2. What Changed
  lines.push(`## 2. What Changed`)
  lines.push(``)
  if (run.changeSet) {
    lines.push(`- **ChangeSet ID:** \`${run.changeSet.id}\``)
    lines.push(`- **Approval Required:** \`${run.approvalState.required}\``)
    lines.push(`- **User Approved:** \`${run.approvalState.approved}\``)
    if (run.approvalState.approvedAt) {
      lines.push(
        `- **Approved Timestamp:** ${new Date(run.approvalState.approvedAt).toISOString()}`
      )
    }
    lines.push(`- **Application Applied:** \`${run.applicationState.applied}\``)
    if (run.applicationState.recoveryId) {
      lines.push(`- **Recovery Record ID:** \`${run.applicationState.recoveryId}\``)
    }
    lines.push(``)

    lines.push(`### Modified Files & Cryptographic Fingerprints`)
    lines.push(``)
    lines.push(`| File Path | Operation | Original SHA-256 | Proposed SHA-256 | Risk |`)
    lines.push(`|---|---|---|---|---|`)
    for (const ch of run.changeSet.changes) {
      lines.push(
        `| \`${ch.filePath}\` | \`${ch.operation}\` | \`${ch.originalContentHash.slice(0, 12)}...\` | \`${ch.resultingContentHash.slice(0, 12)}...\` | \`${ch.risk}\` |`
      )
    }
    lines.push(``)
  } else {
    lines.push(`*No ChangeSet was generated for this run.*`)
    lines.push(``)
  }

  // 3. Rollback Status (if applicable)
  if (run.rollbackInfo) {
    lines.push(`### Safe Rollback Record`)
    lines.push(``)
    lines.push(`- **Rolled Back At:** ${new Date(run.rollbackInfo.rolledBackAt).toISOString()}`)
    lines.push(`- **Restored Files:** ${run.rollbackInfo.restoredFiles.join(', ')}`)
    lines.push(`- **Reason:** ${run.rollbackInfo.reason}`)
    lines.push(`- **Success:** \`${run.rollbackInfo.success}\``)
    lines.push(``)
  }

  // 4. Dependency Synchronization State
  lines.push(`## 3. Dependency Synchronization State`)
  lines.push(``)
  if (run.dependencySyncState) {
    lines.push(`- **Package Manager:** \`${run.dependencySyncState.packageManager}\``)
    lines.push(`- **Status:** \`${run.dependencySyncState.status.toUpperCase()}\``)
    lines.push(`- **Observation:** ${run.dependencySyncState.details}`)
    lines.push(``)
    if (run.dependencySyncState.evidence.length > 0) {
      lines.push(`### Dependency Evidence`)
      for (const ev of run.dependencySyncState.evidence) {
        lines.push(`- **${ev.source}:** ${ev.details}`)
      }
      lines.push(``)
    }
  } else {
    lines.push(`*Dependency synchronization state was not evaluated during this run.*`)
    lines.push(``)
  }

  // 5. Verification Checks & Baseline Comparison
  lines.push(`## 4. Verification Checks & Behavioral Comparison`)
  lines.push(``)
  if (run.candidateVerification && run.candidateVerification.checksExecuted.length > 0) {
    lines.push(`| Check Name | Baseline Status | Candidate Status | Exit Code Diff | Outcome |`)
    lines.push(`|---|---|---|---|---|`)
    for (const ce of run.candidateVerification.checksExecuted) {
      const bStatus = ce.baseline ? ce.baseline.status.toUpperCase() : 'NONE'
      const cStatus = ce.candidateRun ? ce.candidateRun.status.toUpperCase() : 'NONE'
      const exitDiff = ce.comparison
        ? `B:${ce.comparison.exitCodeDiff.baseline ?? 'none'} → C:${ce.comparison.exitCodeDiff.candidate ?? 'none'}`
        : 'N/A'
      lines.push(
        `| **${ce.check.name}** | \`${bStatus}\` | \`${cStatus}\` | \`${exitDiff}\` | \`${ce.outcome.toUpperCase()}\` |`
      )
    }
    lines.push(``)
  } else if (run.baselineReferences.length > 0) {
    lines.push(`### Pre-Modernization Baselines`)
    lines.push(``)
    lines.push(`| Check Name | Baseline ID | Status | Exit Code | Output Hash |`)
    lines.push(`|---|---|---|---|---|`)
    for (const b of run.baselineReferences) {
      lines.push(
        `| ${b.checkName} | \`${b.baselineId}\` | \`${b.status}\` | ${b.exitCode ?? 'none'} | \`${b.outputHash.slice(0, 12)}...\` |`
      )
    }
    lines.push(``)
  } else {
    lines.push(`*No verification checks were executed for this run.*`)
    lines.push(``)
  }

  // 6. Observed Evidence Items
  if (run.evidence.length > 0) {
    lines.push(`## 5. Observed Evidence Catalog`)
    lines.push(``)
    for (const ev of run.evidence) {
      lines.push(`### ${ev.title}`)
      lines.push(`- **Observation:** ${ev.observation}`)
      lines.push(`- **Significance:** ${ev.whyItMatters}`)
      lines.push(`- **Source:** \`${ev.source}\``)
      lines.push(``)
    }
  }

  // 7. Final Decision & Outcome
  lines.push(`## 6. Final Outcome & Engine Conclusion`)
  lines.push(``)
  if (run.finalOutcome) {
    lines.push(`> **Decision:** \`${run.finalOutcome.outcome.toUpperCase()}\``)
    lines.push(`> `)
    lines.push(`> **Conclusion:** ${run.finalOutcome.reason}`)
  } else {
    lines.push(`> **Decision:** \`${run.lifecycleStatus.toUpperCase()}\``)
    lines.push(`> `)
    lines.push(`> Modernization run has not reached a final verification decision.`)
  }
  lines.push(``)

  // 8. Explicit Limitations & Boundaries
  lines.push(`## 7. Explicit Limitations`)
  lines.push(``)
  lines.push(
    `The following explicit technical limitations apply to this modernization analysis and outcome:`
  )
  lines.push(``)
  for (const lim of run.limitations) {
    lines.push(`- ${lim}`)
  }
  lines.push(``)
  lines.push(`---`)
  lines.push(`*Report generated by Modernization Engine • Local & Evidence-Based Analysis*`)

  return lines.join('\n')
}

/**
 * Generates an exportable JSON representation of the Modernization Evidence Report.
 */
export function generateEvidenceReportJson(run: ModernizationRun): string {
  return JSON.stringify(run, null, 2)
}

/**
 * Exports the complete Modernization Evidence Report in either Markdown or JSON format.
 */
export async function exportEvidenceReport(
  projectPath: string,
  runId: string,
  format: 'markdown' | 'json' = 'markdown'
): Promise<EvidenceReportExport> {
  const run = await getModernizationRun(projectPath, runId)
  if (!run) {
    throw new Error(`ModernizationRun "${runId}" not found.`)
  }

  const content =
    format === 'markdown' ? generateEvidenceReportMarkdown(run) : generateEvidenceReportJson(run)

  return {
    runId: run.runId,
    format,
    content,
    timestamp: Date.now()
  }
}
