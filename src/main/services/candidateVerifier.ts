import * as path from 'path'
import * as crypto from 'crypto'
import type {
  CandidateVerificationContext,
  CandidateEvidenceItem,
  CandidateCheckExecution,
  CandidateRun,
  DependencySyncState,
  CandidateVerificationOutcome,
  VerificationCheck
} from '../../preload/index.d'
import { getChangeSet, loadRecoveryRecord } from './changeExecutor.ts'
import {
  loadHistory,
  saveCandidateRun,
  saveCandidateVerificationContext
} from './verificationStorage.ts'
import { detectVerificationChecks } from './verificationDetector.ts'
import { executeVerificationCheck } from './verificationRunner.ts'
import { compareBaselineAndCandidate } from './verificationComparator.ts'
import { detectDependencySyncState } from './dependencySyncDetector.ts'

export interface CandidateVerificationOptions {
  overrideSyncState?: DependencySyncState
  packageManager?: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'Unknown'
  checks?: VerificationCheck[]
}

/**
 * Executes a controlled, traceable candidate verification run linked directly
 * to an applied ChangeSet and its immutable baseline.
 */
export async function verifyCandidateChangeSet(
  projectRoot: string,
  changeSetId: string,
  userApproved: boolean,
  checkIds?: string[],
  options?: CandidateVerificationOptions
): Promise<CandidateVerificationContext> {
  const verifiedTimestamp = Date.now()
  const contextId = `cand_ctx_${verifiedTimestamp}_${crypto.randomBytes(4).toString('hex')}`

  if (!projectRoot || typeof projectRoot !== 'string') {
    throw new Error('Project root must be a valid directory path.')
  }

  if (userApproved !== true) {
    throw new Error(
      'Execution rejected: explicit user approval is strictly required before candidate verification can proceed.'
    )
  }

  if (!changeSetId || typeof changeSetId !== 'string') {
    throw new Error('Invalid changeSetId provided for candidate verification.')
  }

  // 1. Locate and validate the ChangeSet
  let changeSet = getChangeSet(changeSetId)
  if (!changeSet) {
    // Attempt fallback from recovery record
    const projectName = path.basename(projectRoot)
    const recovery = await loadRecoveryRecord(projectName, changeSetId)
    if (recovery) {
      changeSet = {
        id: recovery.changeSetId,
        projectId: recovery.projectId,
        projectName: recovery.projectId,
        projectPath: recovery.projectPath,
        target: recovery.target,
        createdAt: recovery.timestamp,
        status: 'applied',
        supportStatus: 'supported',
        changes: recovery.files.map((f) => ({
          id: `rec_${f.filePath}`,
          operation: 'dependency_version_update',
          filePath: f.filePath,
          description: `Applied modification to ${f.filePath}`,
          reason: 'Recovered applied change',
          originalContentHash: f.originalHash,
          resultingContentHash: f.resultingHash,
          evidence: [`Recovered from ${recovery.changeSetId}`],
          risk: 'MEDIUM',
          recommendedChecks: [],
          requiresApproval: true
        })),
        summary: {
          totalFiles: recovery.files.length,
          totalOperations: recovery.files.length,
          riskBreakdown: { high: 0, medium: recovery.files.length, low: 0, unverified: 0 }
        }
      }
    }
  }

  if (!changeSet) {
    throw new Error(`ChangeSet "${changeSetId}" not found in active session or recovery storage.`)
  }

  const normProjectRoot = path.resolve(projectRoot)
  const normChangeRoot = path.resolve(changeSet.projectPath)

  // 2. Reject unrelated candidate verification
  if (normProjectRoot !== normChangeRoot) {
    const blockedContext: CandidateVerificationContext = {
      id: contextId,
      projectId: changeSet.projectId,
      projectName: changeSet.projectName,
      projectPath: projectRoot,
      changeSetId,
      target: changeSet.target,
      appliedTimestamp: changeSet.createdAt,
      verifiedTimestamp,
      dependencySyncState: {
        status: 'blocked',
        packageManager: options?.packageManager || 'npm',
        targetType: changeSet.target.type,
        details: 'Project identity mismatch between ChangeSet and active project root.',
        evidence: [],
        limitations: [
          'Unrelated candidate verification runs cannot be attached to a ChangeSet for a different project.'
        ]
      },
      checksExecuted: [],
      outcome: 'verification_blocked',
      outcomeReason: `Project identity mismatch: ChangeSet belongs to "${changeSet.projectPath}", but active project is "${projectRoot}". Unrelated verification runs cannot be attached to this ChangeSet.`,
      evidence: [
        {
          id: 'ev_proj_mismatch',
          title: 'Project Identity Conflict',
          observation: `Target project ${normProjectRoot} differs from changeset origin ${normChangeRoot}.`,
          whyItMatters:
            'Preserves cryptographic traceability and avoids cross-project contamination.',
          source: 'ChangeSet Registry',
          severity: 'error'
        }
      ],
      limitations: ['Candidate verification blocked due to project path mismatch.']
    }
    return blockedContext
  }

  // 3. Verify ChangeSet is in applied state
  if (changeSet.status !== 'applied') {
    const blockedContext: CandidateVerificationContext = {
      id: contextId,
      projectId: changeSet.projectId,
      projectName: changeSet.projectName,
      projectPath: projectRoot,
      changeSetId,
      target: changeSet.target,
      appliedTimestamp: changeSet.createdAt,
      verifiedTimestamp,
      dependencySyncState: {
        status: 'blocked',
        packageManager: options?.packageManager || 'npm',
        targetType: changeSet.target.type,
        details: `ChangeSet status is "${changeSet.status}". Candidate verification requires an applied changeset.`,
        evidence: [],
        limitations: ['ChangeSet must be approved and applied before candidate verification.']
      },
      checksExecuted: [],
      outcome: 'verification_blocked',
      outcomeReason: `ChangeSet "${changeSetId}" is in status "${changeSet.status}". Candidate verification requires an applied changeset.`,
      evidence: [
        {
          id: 'ev_unapplied',
          title: 'ChangeSet Not Applied',
          observation: `ChangeSet "${changeSetId}" is currently in "${changeSet.status}" state.`,
          whyItMatters: 'Candidate verification cannot validate unapplied or rolled-back changes.',
          source: `ChangeSet: ${changeSetId}`,
          severity: 'warning'
        }
      ],
      limitations: ['ChangeSet is not currently active on disk.']
    }
    return blockedContext
  }

  // 4. Establish Dependency Synchronization State
  const dependencySyncState =
    options?.overrideSyncState ||
    (await detectDependencySyncState(
      projectRoot,
      changeSet.target,
      options?.packageManager || 'npm'
    ))

  // 5. Load Immutable Baseline History
  const history = await loadHistory(projectRoot)
  if (history.baselines.length === 0) {
    const blockedContext: CandidateVerificationContext = {
      id: contextId,
      projectId: changeSet.projectId,
      projectName: changeSet.projectName,
      projectPath: projectRoot,
      changeSetId,
      target: changeSet.target,
      appliedTimestamp: changeSet.createdAt,
      verifiedTimestamp,
      dependencySyncState,
      checksExecuted: [],
      outcome: 'verification_blocked',
      outcomeReason:
        'Cannot verify candidate: No baseline records found for project. Capture an immutable baseline before running candidate verification.',
      evidence: [
        {
          id: 'ev_missing_baseline',
          title: 'Missing Immutable Baseline',
          observation: 'Zero baseline records were located in application storage.',
          whyItMatters:
            'Baseline provides the reference observable behavior for regression comparison.',
          source: 'verification-history',
          severity: 'error'
        }
      ],
      limitations: ['Candidate verification cannot be evaluated without an existing baseline.']
    }
    return blockedContext
  }

  // 6. Detect Applicable Verification Checks
  const detectedChecks = options?.checks || (await detectVerificationChecks(projectRoot))
  let applicableChecks = detectedChecks.filter((c) => c.isAvailable)
  if (checkIds && checkIds.length > 0) {
    applicableChecks = applicableChecks.filter((c) => checkIds.includes(c.id))
  }

  if (applicableChecks.length === 0) {
    const blockedContext: CandidateVerificationContext = {
      id: contextId,
      projectId: changeSet.projectId,
      projectName: changeSet.projectName,
      projectPath: projectRoot,
      changeSetId,
      target: changeSet.target,
      appliedTimestamp: changeSet.createdAt,
      verifiedTimestamp,
      dependencySyncState,
      checksExecuted: [],
      outcome: 'verification_blocked',
      outcomeReason: 'No verification checks are available to execute for this project.',
      evidence: [
        {
          id: 'ev_no_checks',
          title: 'No Available Verification Checks',
          observation: 'Project scanner found zero available test, typecheck, or build checks.',
          whyItMatters:
            'Verification requires executable scripts or configs (e.g. package.json test script).',
          source: 'verificationDetector',
          severity: 'warning'
        }
      ],
      limitations: ['No checks could be executed for this candidate state.']
    }
    return blockedContext
  }

  // 7. Execute Approved Candidate Checks
  const checksExecuted: CandidateCheckExecution[] = []
  const evidenceList: CandidateEvidenceItem[] = []

  // Add initial ChangeSet application evidence
  evidenceList.push({
    id: `ev_changeset_${changeSet.id}`,
    title: `Applied Modernization: ${changeSet.target.title}`,
    observation: `ChangeSet "${changeSet.id}" modified ${changeSet.changes.length} file(s): ${changeSet.changes.map((c) => c.filePath).join(', ')}.`,
    whyItMatters: 'Identifies the exact code and manifest changes comprising the candidate state.',
    source: `ChangeSet ${changeSet.id}`,
    severity: 'info'
  })

  // Add dependency sync state evidence
  evidenceList.push({
    id: `ev_sync_${dependencySyncState.status}`,
    title: `Dependency Synchronization: ${dependencySyncState.status.toUpperCase()}`,
    observation: dependencySyncState.details,
    whyItMatters: 'Establishes whether node_modules reflects the modernized target specification.',
    source: dependencySyncState.evidence.map((e) => e.source).join(', ') || 'node_modules',
    limitation: dependencySyncState.limitations.join(' ') || undefined,
    severity:
      dependencySyncState.status === 'synchronized' || dependencySyncState.status === 'not_required'
        ? 'positive'
        : 'warning'
  })

  let anyCheckRegressed = false
  let anyCheckImproved = false
  let anyCheckNotComparable = false
  let validComparisonCount = 0

  for (const check of applicableChecks) {
    const baselinesForCheck = history.baselines.filter((b) => b.checkId === check.id)
    const latestBaseline = baselinesForCheck[baselinesForCheck.length - 1]

    if (!latestBaseline) {
      checksExecuted.push({
        check,
        outcome: 'blocked'
      })
      evidenceList.push({
        id: `ev_check_nobase_${check.id}`,
        title: `${check.name}: Baseline Missing`,
        observation: `Check "${check.name}" was available, but no baseline record exists.`,
        whyItMatters:
          'Cannot evaluate behavioral regression without a pre-modernization reference.',
        source: check.commandDisplay,
        limitation: 'Check was omitted from comparison.',
        severity: 'warning'
      })
      continue
    }

    // Execute check in safe child process
    const execResult = await executeVerificationCheck(projectRoot, check)

    const candidateRun: CandidateRun = {
      id: `cand_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      baselineId: latestBaseline.id,
      changeSetId: changeSet.id,
      projectId: changeSet.projectId,
      projectName: changeSet.projectName,
      projectPath: projectRoot,
      timestamp: Date.now(),
      checkId: check.id,
      checkName: check.name,
      checkType: check.type,
      commandDisplay: check.commandDisplay,
      exitCode: execResult.exitCode,
      stdout: execResult.stdout,
      stderr: execResult.stderr,
      durationMs: execResult.durationMs,
      outputHash: execResult.outputHash,
      status: execResult.status,
      environment: execResult.environment
    }

    const comparison = compareBaselineAndCandidate(latestBaseline, candidateRun)
    await saveCandidateRun(projectRoot, candidateRun, comparison)

    checksExecuted.push({
      check,
      baseline: latestBaseline,
      candidateRun,
      comparison,
      outcome: comparison.status
    })

    validComparisonCount++

    if (comparison.status === 'regression_detected') {
      anyCheckRegressed = true
    } else if (comparison.status === 'improved') {
      anyCheckImproved = true
    } else if (comparison.status === 'not_comparable') {
      anyCheckNotComparable = true
    }

    evidenceList.push({
      id: `ev_check_${check.id}`,
      title: `${check.name} Verification`,
      observation: `Candidate exitCode=${candidateRun.exitCode} (${candidateRun.status}) in ${candidateRun.durationMs}ms; Baseline exitCode=${latestBaseline.exitCode} (${latestBaseline.status}) in ${latestBaseline.durationMs}ms. Comparison: ${comparison.status}.`,
      whyItMatters: 'Direct comparison of observable output and exit codes against baseline.',
      source: check.commandDisplay,
      limitation: `Limited to the test cases and coverage executed by "${check.commandDisplay}".`,
      severity:
        comparison.status === 'preserved'
          ? 'positive'
          : comparison.status === 'regression_detected'
            ? 'error'
            : 'info'
    })
  }

  // 8. Deterministic Outcome Classification
  let outcome: CandidateVerificationOutcome
  let outcomeReason: string

  if (validComparisonCount === 0) {
    outcome = 'verification_blocked'
    outcomeReason =
      'Candidate verification could not evaluate any checks because matching baselines were missing.'
  } else if (anyCheckRegressed) {
    outcome = 'regression_detected'
    outcomeReason =
      'One or more verification checks demonstrated an observable behavioral regression compared to the baseline.'
  } else if (anyCheckNotComparable) {
    outcome = 'not_comparable'
    outcomeReason =
      'Candidate verification could not be compared reliably due to check timeout or execution failure.'
  } else if (dependencySyncState.status === 'not_synchronized') {
    // Conservative rule: cannot claim no regression if dependencies are stale
    outcome = 'not_comparable'
    outcomeReason =
      'Verification checks passed, but installed dependencies are not synchronized with the modernization target. Observed results reflect pre-modernization dependencies and cannot validate the target.'
  } else if (dependencySyncState.status === 'unknown') {
    outcome = 'not_comparable'
    outcomeReason =
      'Verification checks completed, but dependency synchronization status could not be established. Candidate results cannot be confirmed as representative.'
  } else if (dependencySyncState.status === 'blocked') {
    outcome = 'verification_blocked'
    outcomeReason =
      'Candidate verification is blocked because required dependency synchronization could not be established.'
  } else if (anyCheckImproved) {
    outcome = 'improved'
    outcomeReason =
      'Candidate resolved one or more previously failing baseline checks with no regressions observed in remaining checks.'
  } else {
    outcome = 'no_regression_detected'
    outcomeReason = 'No regression detected against the observed verification baseline.'
  }

  // 9. Collect Limitations
  const limitations: string[] = [
    'Verification is bounded by the existing test suite and checks; passing checks do not prove universal behavioral equivalence or absence of untested regressions.'
  ]

  for (const lim of dependencySyncState.limitations) {
    if (!limitations.includes(lim)) {
      limitations.push(lim)
    }
  }

  const context: CandidateVerificationContext = {
    id: contextId,
    projectId: changeSet.projectId,
    projectName: changeSet.projectName,
    projectPath: projectRoot,
    changeSetId,
    target: changeSet.target,
    appliedTimestamp: changeSet.createdAt,
    verifiedTimestamp,
    dependencySyncState,
    checksExecuted,
    outcome,
    outcomeReason,
    evidence: evidenceList,
    limitations
  }

  // 10. Persist context to storage
  await saveCandidateVerificationContext(projectRoot, context)

  return context
}
