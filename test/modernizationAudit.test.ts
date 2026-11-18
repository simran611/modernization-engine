import { test, describe, beforeEach, afterEach } from 'node:test'
import * as assert from 'node:assert/strict'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import * as crypto from 'crypto'
import {
  createModernizationRun,
  persistModernizationRun,
  getModernizationRun,
  listModernizationRuns,
  appendLifecycleEvent,
  computeProjectId,
  verifyRunIntegrity,
  recordChangeSetGenerated,
  recordChangeSetApproved,
  recordChangeSetApplied,
  recordDependencySyncState,
  recordCandidateVerification,
  recordRollback,
  exportEvidenceReport,
  setCustomAuditDirectory,
  clearActiveRuns
} from '../src/main/services/modernizationRunManager.ts'
import {
  saveBaseline,
  clearHistory,
  setCustomStorageDirectory
} from '../src/main/services/verificationStorage.ts'
import {
  storeChangeSet,
  applyChangeSet,
  rollbackChangeSet,
  clearActiveChangeSets,
  setCustomRecoveryDirectory
} from '../src/main/services/changeExecutor.ts'
import { generateChangeSet } from '../src/main/services/changePlanner.ts'
import { verifyCandidateChangeSet } from '../src/main/services/candidateVerifier.ts'
import type {
  ModernizationTarget,
  ProjectSummary,
  VerificationCheck,
  Baseline,
  DependencySyncState
} from '../src/preload/index.d'

describe('Milestone 7: Modernization Evidence & Audit Trail', () => {
  let tempAuditDir: string
  let tempStorageDir: string
  let tempRecoveryDir: string
  let tempProjectA: string
  let tempProjectB: string

  const mockTarget: ModernizationTarget = {
    id: 'target:react-upgrade',
    type: 'dependency_upgrade',
    title: 'Upgrade React to v19',
    description: 'Modernize React from v18 to v19',
    packageName: 'react',
    currentVersion: '^18.2.0',
    targetVersion: '^19.0.0'
  }

  const mockProjectSummary: ProjectSummary = {
    name: 'audit-test-project',
    path: '',
    projectType: 'Node.js (TypeScript)',
    framework: 'React',
    packageManager: 'npm',
    languages: [{ language: 'TypeScript', extension: '.tsx', fileCount: 2, percentage: 100 }],
    configFiles: ['package.json'],
    hasTests: true,
    testDetails: { hasTestScript: true, testFilesCount: 1, framework: 'node:test' },
    scanStats: { totalFilesScanned: 2, totalDirectoriesScanned: 1, scanTruncated: false }
  }

  const mockChecks: VerificationCheck[] = [
    {
      id: 'check:test',
      name: 'Project Test Suite',
      description: 'Run project tests',
      type: 'test',
      commandDisplay: 'npm test',
      executable: 'node',
      args: ['-e', 'console.log("Tests: 1 passed"); process.exit(0)'],
      expectedResult: 'exit code 0',
      timeoutMs: 5000,
      requiresApproval: true,
      safetyNotes: 'safe test execution',
      isAvailable: true
    }
  ]

  beforeEach(() => {
    tempAuditDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-test-audit-'))
    tempStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-test-storage-'))
    tempRecoveryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-test-recovery-'))
    tempProjectA = fs.mkdtempSync(path.join(os.tmpdir(), 'med-proj-a-'))
    tempProjectB = fs.mkdtempSync(path.join(os.tmpdir(), 'med-proj-b-'))

    setCustomAuditDirectory(tempAuditDir)
    setCustomStorageDirectory(tempStorageDir)
    setCustomRecoveryDirectory(tempRecoveryDir)

    // Set up project A repository with valid package.json
    fs.writeFileSync(
      path.join(tempProjectA, 'package.json'),
      JSON.stringify(
        {
          name: 'project-a',
          version: '1.0.0',
          scripts: { test: 'node -e "process.exit(0)"' },
          dependencies: { react: '^18.2.0' }
        },
        null,
        2
      )
    )

    // Set up project B repository with valid package.json
    fs.writeFileSync(
      path.join(tempProjectB, 'package.json'),
      JSON.stringify(
        {
          name: 'project-b',
          version: '1.0.0',
          dependencies: { vue: '^3.0.0' }
        },
        null,
        2
      )
    )
  })

  afterEach(async () => {
    clearActiveRuns()
    clearActiveChangeSets()
    await clearHistory(tempProjectA)
    await clearHistory(tempProjectB)
    setCustomAuditDirectory(null)
    setCustomStorageDirectory(null)
    setCustomRecoveryDirectory(null)

    fs.rmSync(tempAuditDir, { recursive: true, force: true })
    fs.rmSync(tempStorageDir, { recursive: true, force: true })
    fs.rmSync(tempRecoveryDir, { recursive: true, force: true })
    fs.rmSync(tempProjectA, { recursive: true, force: true })
    fs.rmSync(tempProjectB, { recursive: true, force: true })
  })

  // Test 1: create modernization run
  test('1. create modernization run initializes record with canonical project identity and target', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)

    assert.ok(run.runId.startsWith('run_'))
    assert.strictEqual(run.projectId, computeProjectId(tempProjectA))
    assert.strictEqual(run.lifecycleStatus, 'planning')
    assert.strictEqual(run.target.id, mockTarget.id)
    assert.strictEqual(run.approvalState.required, true)
    assert.strictEqual(run.approvalState.approved, false)
    assert.strictEqual(run.applicationState.applied, false)
    assert.strictEqual(run.events.length, 1)
    assert.strictEqual(run.events[0].type, 'target_selected')
  })

  // Test 2: persist modernization run
  test('2. persist modernization run writes record to application storage with valid integrity checksum', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const projectId = computeProjectId(tempProjectA)
    const runFilePath = path.join(tempAuditDir, projectId, `${run.runId}.run.json`)

    assert.ok(fs.existsSync(runFilePath), 'Run file must exist in audit directory')
    const raw = fs.readFileSync(runFilePath, 'utf8')
    const parsed = JSON.parse(raw)
    assert.strictEqual(parsed.runId, run.runId)
    assert.strictEqual(parsed.integrity.status, 'valid')
    assert.ok(typeof parsed.integrity.hash === 'string' && parsed.integrity.hash.length === 64)
  })

  // Test 3: reload modernization run after restart
  test('3. reload modernization run after restart restores full run record faithfully from disk', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    appendLifecycleEvent(run, 'impact_analyzed', 'Impact Analysis', { files: 3 })
    await persistModernizationRun(tempProjectA, run)

    // Simulate complete application restart by clearing memory cache
    clearActiveRuns()

    const reloaded = await getModernizationRun(tempProjectA, run.runId)
    assert.ok(reloaded !== null)
    assert.strictEqual(reloaded.runId, run.runId)
    assert.strictEqual(reloaded.events.length, 2)
    assert.strictEqual(reloaded.events[1].type, 'impact_analyzed')
  })

  // Test 4: append lifecycle event
  test('4. append lifecycle event records event ID, timestamp, stage, and structured metadata', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const evt = appendLifecycleEvent(run, 'changeset_reviewed', 'User Review', {
      reviewedBy: 'local_user',
      approved: true
    })

    assert.ok(evt.id.startsWith('evt_'))
    assert.strictEqual(evt.runId, run.runId)
    assert.strictEqual(evt.type, 'changeset_reviewed')
    assert.strictEqual(evt.stage, 'User Review')
    assert.strictEqual(evt.metadata.reviewedBy, 'local_user')
    assert.strictEqual(run.events[run.events.length - 1], evt)
  })

  // Test 5: preserve event order
  test('5. preserve event order ensures chronological monotonicity across lifecycle events', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    appendLifecycleEvent(run, 'changeset_generated', 'Proposal')
    appendLifecycleEvent(run, 'changeset_approved', 'Approval')
    appendLifecycleEvent(run, 'changeset_applied', 'Application')
    await persistModernizationRun(tempProjectA, run)

    assert.strictEqual(run.events.length, 4)
    for (let i = 1; i < run.events.length; i++) {
      assert.ok(
        run.events[i].timestamp >= run.events[i - 1].timestamp,
        `Event ${i} must have timestamp >= event ${i - 1}`
      )
    }

    const integrity = verifyRunIntegrity(run)
    assert.strictEqual(integrity.status, 'valid')
    assert.strictEqual(integrity.warnings.length, 0)
  })

  // Test 6: project isolation
  test('6. project isolation guarantees Project A runs never leak into Project B', async () => {
    const runA = await createModernizationRun(tempProjectA, mockTarget)
    const targetB: ModernizationTarget = {
      id: 'target:vue-upgrade',
      type: 'dependency_upgrade',
      title: 'Upgrade Vue',
      description: 'Upgrade Vue library',
      currentVersion: '^3.0.0',
      targetVersion: '^3.4.0'
    }
    const runB = await createModernizationRun(tempProjectB, targetB)

    const listA = await listModernizationRuns(tempProjectA)
    const listB = await listModernizationRuns(tempProjectB)

    assert.strictEqual(listA.length, 1)
    assert.strictEqual(listA[0].runId, runA.runId)
    assert.strictEqual(listB.length, 1)
    assert.strictEqual(listB[0].runId, runB.runId)

    // Attempting to query Run B under Project A path returns null
    const crossQuery = await getModernizationRun(tempProjectA, runB.runId)
    assert.strictEqual(crossQuery, null)
  })

  // Test 7: malformed historical record
  test('7. malformed historical record is handled gracefully without application crash', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const runFilePath = path.join(
      tempAuditDir,
      computeProjectId(tempProjectA),
      `${run.runId}.run.json`
    )

    // Corrupt the file with invalid non-JSON bytes
    fs.writeFileSync(runFilePath, '{ "truncated": true, "corrupted": [unclosed', 'utf8')

    const result = await getModernizationRun(tempProjectA, run.runId)
    assert.strictEqual(result, null)

    const list = await listModernizationRuns(tempProjectA)
    assert.strictEqual(list.length, 0)
  })

  // Test 8: missing historical record
  test('8. missing historical record returns null without error or crash', async () => {
    const nonExistent = await getModernizationRun(tempProjectA, 'run_missing_12345678')
    assert.strictEqual(nonExistent, null)
  })

  // Test 9: historical inspection is read-only
  test('9. historical inspection is strictly read-only and never alters project repository', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const pkgPath = path.join(tempProjectA, 'package.json')
    const originalPkgContent = fs.readFileSync(pkgPath, 'utf8')
    const originalMtime = fs.statSync(pkgPath).mtimeMs

    // Inspect run multiple times
    const inspect1 = await getModernizationRun(tempProjectA, run.runId)
    const inspect2 = await getModernizationRun(tempProjectA, run.runId)
    assert.ok(inspect1 !== null && inspect2 !== null)

    // Verify package.json is unmodified
    const afterPkgContent = fs.readFileSync(pkgPath, 'utf8')
    const afterMtime = fs.statSync(pkgPath).mtimeMs

    assert.strictEqual(afterPkgContent, originalPkgContent)
    assert.strictEqual(afterMtime, originalMtime)
  })

  // Test 10: ChangeSet linked correctly
  test('10. ChangeSet linked correctly transitions run to review_required with exact operations', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const changeSet = await generateChangeSet(
      tempProjectA,
      mockProjectSummary,
      mockTarget,
      mockChecks
    )

    const updatedRun = await recordChangeSetGenerated(tempProjectA, run.runId, changeSet)

    assert.strictEqual(updatedRun.lifecycleStatus, 'review_required')
    assert.ok(updatedRun.changeSet)
    assert.strictEqual(updatedRun.changeSet.id, changeSet.id)
    assert.strictEqual(updatedRun.approvalState.required, true)
    assert.strictEqual(updatedRun.approvalState.approved, false)

    const lastEvent = updatedRun.events[updatedRun.events.length - 1]
    assert.strictEqual(lastEvent.type, 'changeset_generated')
  })

  // Test 11: baseline linked correctly
  test('11. baseline linked correctly captures pre-modernization verification references', async () => {
    const baseline: Baseline = {
      id: 'base_101',
      projectId: 'project-a',
      projectName: 'project-a',
      projectPath: tempProjectA,
      timestamp: Date.now(),
      checkId: 'check:test',
      checkName: 'Project Test Suite',
      checkType: 'test',
      commandDisplay: 'npm test',
      exitCode: 0,
      stdout: 'Tests: 1 passed',
      stderr: '',
      durationMs: 95,
      outputHash: crypto.createHash('sha256').update('Tests: 1 passed').digest('hex'),
      status: 'pass',
      environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
      isImmutable: true
    }
    await saveBaseline(tempProjectA, baseline)

    const run = await createModernizationRun(tempProjectA, mockTarget)
    assert.strictEqual(run.baselineReferences.length, 1)
    assert.strictEqual(run.baselineReferences[0].baselineId, 'base_101')
    assert.strictEqual(run.baselineReferences[0].checkId, 'check:test')
    assert.strictEqual(run.baselineReferences[0].status, 'pass')
  })

  // Test 12: candidate verification linked correctly
  test('12. candidate verification linked correctly records executed checks and comparisons', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const changeSet = await generateChangeSet(
      tempProjectA,
      mockProjectSummary,
      mockTarget,
      mockChecks
    )
    storeChangeSet(changeSet)
    await recordChangeSetGenerated(tempProjectA, run.runId, changeSet)
    await recordChangeSetApproved(tempProjectA, run.runId)
    const applyRes = await applyChangeSet(tempProjectA, changeSet.id, true)
    await recordChangeSetApplied(tempProjectA, run.runId, applyRes)

    // Save baseline
    const baseline: Baseline = {
      id: 'base_candidate_link',
      projectId: 'project-a',
      projectName: 'project-a',
      projectPath: tempProjectA,
      timestamp: Date.now(),
      checkId: 'check:test',
      checkName: 'Project Test Suite',
      checkType: 'test',
      commandDisplay: 'npm test',
      exitCode: 0,
      stdout: 'Tests: 1 passed',
      stderr: '',
      durationMs: 80,
      outputHash: crypto.createHash('sha256').update('Tests: 1 passed').digest('hex'),
      status: 'pass',
      environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
      isImmutable: true
    }
    await saveBaseline(tempProjectA, baseline)

    // Execute candidate verification
    const context = await verifyCandidateChangeSet(
      tempProjectA,
      changeSet.id,
      true,
      ['check:test'],
      {
        checks: mockChecks,
        overrideSyncState: {
          status: 'synchronized',
          packageManager: 'npm',
          targetType: 'dependency_upgrade',
          details: 'Package react is synchronized',
          evidence: [],
          limitations: []
        }
      }
    )

    const verifiedRun = await recordCandidateVerification(tempProjectA, run.runId, context)

    assert.ok(verifiedRun.candidateVerification)
    assert.strictEqual(verifiedRun.candidateVerification.id, context.id)
    assert.strictEqual(verifiedRun.lifecycleStatus, 'completed')
    assert.strictEqual(verifiedRun.finalOutcome?.outcome, 'no_regression_detected')
    assert.ok(verifiedRun.comparisonResult && verifiedRun.comparisonResult['check:test'])
  })

  // Test 13: dependency state preserved
  test('13. dependency state preserved retains observable package manager evidence and limitations', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const syncState: DependencySyncState = {
      status: 'not_synchronized',
      packageManager: 'npm',
      targetType: 'dependency_upgrade',
      details: 'react is missing from node_modules',
      evidence: [
        {
          packageName: 'react',
          details: 'Directory node_modules/react does not exist',
          source: 'node_modules inspector'
        }
      ],
      limitations: ['Verification was performed without installed modernized packages.']
    }

    const updated = await recordDependencySyncState(tempProjectA, run.runId, syncState)

    assert.ok(updated.dependencySyncState)
    assert.strictEqual(updated.dependencySyncState.status, 'not_synchronized')
    assert.strictEqual(updated.dependencySyncState.evidence.length, 1)
    assert.ok(
      updated.limitations.includes(
        'Verification was performed without installed modernized packages.'
      )
    )
  })

  // Test 14: comparison preserved
  test('14. comparison preserved retains output matching status and exit code diffs', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const context = {
      id: 'ctx_mock_compare',
      projectId: 'project-a',
      projectName: 'project-a',
      projectPath: tempProjectA,
      changeSetId: 'cs_123',
      target: mockTarget,
      appliedTimestamp: Date.now() - 5000,
      verifiedTimestamp: Date.now(),
      dependencySyncState: {
        status: 'synchronized' as const,
        packageManager: 'npm' as const,
        targetType: 'dependency_upgrade' as const,
        details: 'synchronized',
        evidence: [],
        limitations: []
      },
      checksExecuted: [
        {
          check: mockChecks[0],
          outcome: 'preserved' as const,
          comparison: {
            checkId: 'check:test',
            status: 'preserved' as const,
            outputStatus: 'exact_match' as const,
            baselineSummary: {
              id: 'b1',
              exitCode: 0,
              status: 'pass' as const,
              durationMs: 90,
              timestamp: Date.now()
            },
            candidateSummary: {
              id: 'c1',
              exitCode: 0,
              status: 'pass' as const,
              durationMs: 95,
              timestamp: Date.now()
            },
            exitCodeDiff: { baseline: 0, candidate: 0, changed: false },
            durationDiffMs: 5,
            evidence: ['Exit code unchanged (0)'],
            suggestedAction: 'No action required',
            limitations: []
          }
        }
      ],
      outcome: 'no_regression_detected' as const,
      outcomeReason: 'No regression detected against the observed verification baseline.',
      evidence: [],
      limitations: []
    }

    const updated = await recordCandidateVerification(tempProjectA, run.runId, context)
    assert.ok(updated.comparisonResult)
    assert.strictEqual(updated.comparisonResult['check:test'].status, 'preserved')
    assert.strictEqual(updated.comparisonResult['check:test'].outputStatus, 'exact_match')
  })

  // Test 15: final outcome preserved
  test('15. final outcome preserved retains engine conclusion without loss', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const context = {
      id: 'ctx_outcome_check',
      projectId: 'project-a',
      projectName: 'project-a',
      projectPath: tempProjectA,
      changeSetId: 'cs_123',
      target: mockTarget,
      appliedTimestamp: Date.now() - 1000,
      verifiedTimestamp: Date.now(),
      dependencySyncState: {
        status: 'synchronized' as const,
        packageManager: 'npm' as const,
        targetType: 'dependency_upgrade' as const,
        details: 'synchronized',
        evidence: [],
        limitations: []
      },
      checksExecuted: [],
      outcome: 'improved' as const,
      outcomeReason: 'Candidate resolved previous baseline test failures.',
      evidence: [],
      limitations: []
    }

    await recordCandidateVerification(tempProjectA, run.runId, context)
    clearActiveRuns()

    const reloaded = await getModernizationRun(tempProjectA, run.runId)
    assert.ok(reloaded)
    assert.strictEqual(reloaded.finalOutcome?.outcome, 'improved')
    assert.strictEqual(
      reloaded.finalOutcome?.reason,
      'Candidate resolved previous baseline test failures.'
    )
  })

  // Test 16: rollback reflected correctly
  test('16. rollback reflected correctly transitions status to rolled_back while preserving failure evidence', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const changeSet = await generateChangeSet(
      tempProjectA,
      mockProjectSummary,
      mockTarget,
      mockChecks
    )
    storeChangeSet(changeSet)
    await recordChangeSetGenerated(tempProjectA, run.runId, changeSet)
    await recordChangeSetApproved(tempProjectA, run.runId)
    const applyRes = await applyChangeSet(tempProjectA, changeSet.id, true)
    await recordChangeSetApplied(tempProjectA, run.runId, applyRes)

    // Execute rollback
    const rollbackRes = await rollbackChangeSet(tempProjectA, changeSet.id)
    assert.strictEqual(rollbackRes.success, true)

    const updated = await recordRollback(tempProjectA, run.runId, rollbackRes)
    assert.strictEqual(updated.lifecycleStatus, 'rolled_back')
    assert.strictEqual(updated.finalOutcome?.outcome, 'rolled_back')
    assert.ok(updated.rollbackInfo)
    assert.strictEqual(updated.rollbackInfo.success, true)
    assert.deepStrictEqual(updated.rollbackInfo.restoredFiles, ['package.json'])

    // Prior application and approval events remain preserved in the audit log
    const eventTypes = updated.events.map((e) => e.type)
    assert.ok(eventTypes.includes('changeset_generated'))
    assert.ok(eventTypes.includes('changeset_approved'))
    assert.ok(eventTypes.includes('changeset_applied'))
    assert.ok(eventTypes.includes('rollback_started'))
    assert.ok(eventTypes.includes('rollback_completed'))
  })

  // Test 17: integrity/hash mismatch produces warning
  test('17. integrity/hash mismatch produces warning when run record is modified externally', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const filePath = path.join(
      tempAuditDir,
      computeProjectId(tempProjectA),
      `${run.runId}.run.json`
    )

    // Tamper with the saved file by modifying target title behind the engine's back
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    parsed.target.title = 'Tampered Target Title'
    fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2), 'utf8')

    clearActiveRuns()
    const tamperedRun = await getModernizationRun(tempProjectA, run.runId)
    assert.ok(tamperedRun)
    assert.strictEqual(tamperedRun.integrity?.status, 'tampered')
    assert.ok(tamperedRun.integrity?.warnings.length > 0)
    assert.ok(tamperedRun.integrity?.warnings[0].includes('checksum mismatch'))
  })

  // Test 18: no project repository pollution
  test('18. no project repository pollution verifies zero audit files are written inside scanned project repo', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    const changeSet = await generateChangeSet(
      tempProjectA,
      mockProjectSummary,
      mockTarget,
      mockChecks
    )
    storeChangeSet(changeSet)
    await recordChangeSetGenerated(tempProjectA, run.runId, changeSet)
    await recordChangeSetApproved(tempProjectA, run.runId)
    const applyRes = await applyChangeSet(tempProjectA, changeSet.id, true)
    await recordChangeSetApplied(tempProjectA, run.runId, applyRes)

    // Inspect tempProjectA directory contents
    const projectFiles = fs.readdirSync(tempProjectA)
    // Only package.json should exist in the project repo
    assert.deepStrictEqual(projectFiles, ['package.json'])
    assert.strictEqual(fs.existsSync(path.join(tempProjectA, '.modernization')), false)
    assert.strictEqual(fs.existsSync(path.join(tempProjectA, 'audit.json')), false)
    assert.strictEqual(fs.existsSync(path.join(tempProjectA, `${run.runId}.run.json`)), false)
  })

  // Test 19: historical evidence does not execute anything
  test('19. historical evidence does not execute anything when inspecting past runs', async () => {
    const run = await createModernizationRun(tempProjectA, mockTarget)
    await persistModernizationRun(tempProjectA, run)

    // Reopen run 10 times consecutively
    for (let i = 0; i < 10; i++) {
      const inspected = await getModernizationRun(tempProjectA, run.runId)
      assert.ok(inspected)
    }

    // Verify project repository is untouched and unchanged
    const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectA, 'package.json'), 'utf8'))
    assert.strictEqual(pkg.dependencies.react, '^18.2.0')
  })

  // Test 20: full end-to-end run from target selection through evidence report
  test('20. full end-to-end run from target selection through exportable evidence report', async () => {
    // 1. Target Selection
    const run = await createModernizationRun(tempProjectA, mockTarget)
    assert.strictEqual(run.lifecycleStatus, 'planning')

    // 2. ChangeSet Generation
    const changeSet = await generateChangeSet(
      tempProjectA,
      mockProjectSummary,
      mockTarget,
      mockChecks
    )
    storeChangeSet(changeSet)
    await recordChangeSetGenerated(tempProjectA, run.runId, changeSet)

    // 3. User Review & Approval
    await recordChangeSetApproved(tempProjectA, run.runId)

    // 4. Controlled Application
    const applyRes = await applyChangeSet(tempProjectA, changeSet.id, true)
    assert.strictEqual(applyRes.success, true)
    await recordChangeSetApplied(tempProjectA, run.runId, applyRes)

    // 5. Dependency Sync State
    const syncState: DependencySyncState = {
      status: 'synchronized',
      packageManager: 'npm',
      targetType: 'dependency_upgrade',
      details: 'Package react version ^19.0.0 matches declaration',
      evidence: [
        {
          packageName: 'react',
          expectedVersion: '^19.0.0',
          installedVersion: '19.0.0',
          details: 'node_modules/react/package.json verified',
          source: 'node_modules'
        }
      ],
      limitations: ['Verification bounded by existing tests.']
    }
    await recordDependencySyncState(tempProjectA, run.runId, syncState)

    // 6. Baseline & Candidate Verification
    const baseline: Baseline = {
      id: 'base_e2e',
      projectId: 'project-a',
      projectName: 'project-a',
      projectPath: tempProjectA,
      timestamp: Date.now(),
      checkId: 'check:test',
      checkName: 'Project Test Suite',
      checkType: 'test',
      commandDisplay: 'npm test',
      exitCode: 0,
      stdout: 'Tests: 1 passed, 1 total',
      stderr: '',
      durationMs: 110,
      outputHash: crypto.createHash('sha256').update('Tests: 1 passed').digest('hex'),
      status: 'pass',
      environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
      isImmutable: true
    }
    await saveBaseline(tempProjectA, baseline)

    const candContext = await verifyCandidateChangeSet(
      tempProjectA,
      changeSet.id,
      true,
      ['check:test'],
      {
        checks: mockChecks,
        overrideSyncState: syncState
      }
    )
    const completedRun = await recordCandidateVerification(tempProjectA, run.runId, candContext)

    assert.strictEqual(completedRun.lifecycleStatus, 'completed')
    assert.strictEqual(completedRun.finalOutcome?.outcome, 'no_regression_detected')

    // 7. Export Markdown Evidence Report
    const mdReport = await exportEvidenceReport(tempProjectA, run.runId, 'markdown')
    assert.strictEqual(mdReport.format, 'markdown')
    assert.ok(mdReport.content.includes('# Modernization Evidence Report'))
    assert.ok(mdReport.content.includes(mockTarget.title))
    assert.ok(mdReport.content.includes('## 1. Why Modernization Was Proposed'))
    assert.ok(mdReport.content.includes('## 2. What Changed'))
    assert.ok(mdReport.content.includes('## 3. Dependency Synchronization State'))
    assert.ok(mdReport.content.includes('## 4. Verification Checks & Behavioral Comparison'))
    assert.ok(mdReport.content.includes('## 6. Final Outcome & Engine Conclusion'))
    assert.ok(mdReport.content.includes('## 7. Explicit Limitations'))

    // Verify strict absence of misleading safety claims
    assert.strictEqual(mdReport.content.includes('guaranteed safe'), false)
    assert.strictEqual(mdReport.content.includes('zero risk'), false)
    assert.strictEqual(mdReport.content.includes('fully proven'), false)

    // 8. Export JSON Evidence Report
    const jsonReport = await exportEvidenceReport(tempProjectA, run.runId, 'json')
    assert.strictEqual(jsonReport.format, 'json')
    const parsedJson = JSON.parse(jsonReport.content)
    assert.strictEqual(parsedJson.runId, run.runId)
    assert.strictEqual(parsedJson.lifecycleStatus, 'completed')
  })
})
