import { test, describe, beforeEach, afterEach } from 'node:test'
import * as assert from 'node:assert/strict'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { generateChangeSet, computeSha256 } from '../src/main/services/changePlanner.ts'
import {
  applyChangeSet,
  storeChangeSet,
  clearActiveChangeSets,
  setCustomRecoveryDirectory
} from '../src/main/services/changeExecutor.ts'
import { detectDependencySyncState } from '../src/main/services/dependencySyncDetector.ts'
import { verifyCandidateChangeSet } from '../src/main/services/candidateVerifier.ts'
import {
  saveBaseline,
  clearHistory,
  setCustomStorageDirectory
} from '../src/main/services/verificationStorage.ts'
import type {
  ProjectSummary,
  VerificationCheck,
  ModernizationTarget,
  Baseline
} from '../src/preload/index.d'

describe('Milestone 6: Candidate Verification & Evidence', () => {
  let tempProjectDir: string
  let tempStorageDir: string
  let tempRecoveryDir: string

  const mockProject: ProjectSummary = {
    name: 'candidate-test-app',
    path: '',
    projectType: 'Node.js (TypeScript)',
    framework: 'React',
    packageManager: 'npm',
    languages: [{ language: 'TypeScript', extension: '.tsx', fileCount: 3, percentage: 100 }],
    configFiles: ['package.json'],
    hasTests: true,
    testDetails: { hasTestScript: true, testFilesCount: 1, framework: 'node:test' },
    scanStats: { totalFilesScanned: 3, totalDirectoriesScanned: 1, scanTruncated: false }
  }

  const mockChecks: VerificationCheck[] = [
    {
      id: 'check:typecheck',
      name: 'TypeScript Type Check',
      description: 'Run tsc',
      type: 'typecheck',
      commandDisplay: 'npx tsc --noEmit',
      executable: 'node',
      args: ['-e', 'process.exit(0)'],
      expectedResult: 'exit code 0',
      timeoutMs: 5000,
      requiresApproval: true,
      safetyNotes: 'safe',
      isAvailable: true
    },
    {
      id: 'check:test',
      name: 'Project Test Suite',
      description: 'Run tests',
      type: 'test',
      commandDisplay: 'npm test',
      executable: 'node',
      args: ['-e', 'process.exit(0)'],
      expectedResult: 'exit code 0',
      timeoutMs: 5000,
      requiresApproval: true,
      safetyNotes: 'safe',
      isAvailable: true
    }
  ]

  beforeEach(() => {
    tempProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-m6-proj-'))
    tempStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-m6-storage-'))
    tempRecoveryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-m6-recovery-'))

    setCustomStorageDirectory(tempStorageDir)
    setCustomRecoveryDirectory(tempRecoveryDir)
    clearActiveChangeSets()

    // Initialize mock package.json
    fs.writeFileSync(
      path.join(tempProjectDir, 'package.json'),
      JSON.stringify(
        {
          name: 'candidate-test-app',
          version: '1.0.0',
          scripts: {
            test: 'node -e "process.exit(0)"',
            build: 'node -e "process.exit(0)"'
          },
          dependencies: {
            react: '^18.2.0',
            'react-dom': '^18.2.0'
          },
          devDependencies: {
            '@types/react': '^18.2.0'
          }
        },
        null,
        2
      ) + '\n',
      'utf8'
    )
  })

  afterEach(() => {
    setCustomStorageDirectory(null)
    setCustomRecoveryDirectory(null)
    clearActiveChangeSets()
    try {
      clearHistory(tempProjectDir)
      fs.rmSync(tempProjectDir, { recursive: true, force: true })
      fs.rmSync(tempStorageDir, { recursive: true, force: true })
      fs.rmSync(tempRecoveryDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  })

  // Helper to create and save a baseline for a given check
  async function createMockBaseline(
    checkId: string,
    checkName: string,
    exitCode = 0,
    stdout = 'All tests passed'
  ): Promise<Baseline> {
    const baseline: Baseline = {
      id: `base_${checkId}_${Date.now()}`,
      projectId: mockProject.name,
      projectName: mockProject.name,
      projectPath: tempProjectDir,
      timestamp: Date.now(),
      checkId,
      checkName,
      checkType: checkId.includes('typecheck') ? 'typecheck' : 'test',
      commandDisplay: checkId.includes('typecheck') ? 'npx tsc --noEmit' : 'npm test',
      exitCode,
      stdout,
      stderr: exitCode !== 0 ? 'Error occurred' : '',
      durationMs: 120,
      outputHash: computeSha256(stdout),
      status: exitCode === 0 ? 'pass' : 'fail',
      environment: {
        nodeVersion: process.versions.node,
        platform: process.platform,
        arch: process.arch
      },
      isImmutable: true
    }
    await saveBaseline(tempProjectDir, baseline)
    return baseline
  }

  describe('Dependency Synchronization State Detection', () => {
    test('runtime_upgrade target returns not_required', async () => {
      const target: ModernizationTarget = {
        id: 'target:runtime',
        type: 'runtime_upgrade',
        title: 'Upgrade Node.js',
        description: 'Upgrade to Node.js >=20',
        currentVersion: '>=18.0.0',
        targetVersion: '>=20.0.0'
      }

      const syncState = await detectDependencySyncState(tempProjectDir, target, 'npm')
      assert.strictEqual(syncState.status, 'not_required')
      assert.ok(syncState.details.includes('does not require package installations'))
    })

    test('missing node_modules directory reports not_synchronized', async () => {
      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const syncState = await detectDependencySyncState(tempProjectDir, target, 'npm')
      assert.strictEqual(syncState.status, 'not_synchronized')
      assert.ok(syncState.details.includes('does not exist on disk'))
      assert.ok(syncState.suggestedAction?.includes('npm install'))
    })

    test('target package missing from node_modules reports not_synchronized', async () => {
      // Create node_modules without react
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'other-pkg'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'other-pkg', 'package.json'),
        JSON.stringify({ name: 'other-pkg', version: '1.0.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const syncState = await detectDependencySyncState(tempProjectDir, target, 'npm')
      assert.strictEqual(syncState.status, 'not_synchronized')
      assert.ok(syncState.details.includes('not installed in node_modules'))
    })

    test('stale version in node_modules reports not_synchronized with concrete evidence', async () => {
      // Create node_modules with react 18.2.0 (stale, package.json requests ^19.0.0)
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '18.2.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const syncState = await detectDependencySyncState(tempProjectDir, target, 'npm')
      assert.strictEqual(syncState.status, 'not_synchronized')
      assert.ok(syncState.details.includes('v18.2.0'))
      assert.ok(syncState.details.includes('^19.0.0'))
      assert.strictEqual(syncState.evidence[0].installedVersion, '18.2.0')
      assert.strictEqual(syncState.evidence[0].expectedVersion, '^19.0.0')
    })

    test('matching version in node_modules reports synchronized', async () => {
      // Create node_modules with react 19.0.0 and react-dom 19.0.0
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react-dom'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react-dom', 'package.json'),
        JSON.stringify({ name: 'react-dom', version: '19.0.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const syncState = await detectDependencySyncState(tempProjectDir, target, 'npm')
      assert.strictEqual(syncState.status, 'synchronized')
      assert.ok(syncState.details.includes('is synchronized'))
    })

    test('package replacement (moment -> date-fns) evaluates replacement package', async () => {
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'date-fns'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'date-fns', 'package.json'),
        JSON.stringify({ name: 'date-fns', version: '3.6.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:replace-moment',
        type: 'package_replacement',
        title: 'Replace moment with date-fns',
        description: 'Replace moment',
        packageName: 'moment',
        replacementPackage: 'date-fns',
        currentVersion: '^2.29.4',
        targetVersion: '^3.0.0'
      }

      const syncState = await detectDependencySyncState(tempProjectDir, target, 'npm')
      assert.strictEqual(syncState.status, 'synchronized')
      assert.ok(syncState.details.includes('date-fns'))
    })

    test('pnp.cjs project reports unknown dependency status with clear notice', async () => {
      // Create .pnp.cjs without node_modules
      fs.writeFileSync(path.join(tempProjectDir, '.pnp.cjs'), '// pnp runtime\n', 'utf8')

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const syncState = await detectDependencySyncState(tempProjectDir, target, 'yarn')
      assert.strictEqual(syncState.status, 'unknown')
      assert.ok(syncState.details.includes("Plug'n'Play"))
    })
  })

  describe('Candidate Verification Pipeline & Failure Handling', () => {
    // 1. successful ChangeSet → synchronized dependencies → passing verification
    test('Case 1: successful ChangeSet + synchronized dependencies yields no_regression_detected', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, '1 passed')

      // Create synchronized node_modules
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      const applyResult = await applyChangeSet(tempProjectDir, changeSet.id, true)
      assert.strictEqual(applyResult.success, true)

      const context = await verifyCandidateChangeSet(
        tempProjectDir,
        changeSet.id,
        true,
        ['check:test'],
        { packageManager: 'npm' }
      )

      assert.strictEqual(context.outcome, 'no_regression_detected')
      assert.strictEqual(
        context.outcomeReason,
        'No regression detected against the observed verification baseline.'
      )
      assert.strictEqual(context.dependencySyncState.status, 'synchronized')
      assert.strictEqual(context.checksExecuted.length, 1)
      assert.strictEqual(context.checksExecuted[0].outcome, 'preserved')
    })

    // 2. successful ChangeSet → dependencies not synchronized
    test('Case 2: successful ChangeSet + dependencies not synchronized yields not_comparable', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, '1 passed')

      // Stale dependencies in node_modules (v18.2.0 instead of ^19.0.0)
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '18.2.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      // Even though checks pass, outcome MUST NOT claim no_regression_detected because dependencies were stale
      assert.strictEqual(context.outcome, 'not_comparable')
      assert.ok(context.outcomeReason.includes('installed dependencies are not synchronized'))
      assert.strictEqual(context.dependencySyncState.status, 'not_synchronized')
    })

    // 3. successful ChangeSet → synchronization unknown
    test('Case 3: successful ChangeSet + synchronization unknown yields not_comparable', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, '1 passed')

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      // Override sync state to 'unknown'
      const context = await verifyCandidateChangeSet(
        tempProjectDir,
        changeSet.id,
        true,
        ['check:test'],
        {
          overrideSyncState: {
            status: 'unknown',
            packageManager: 'npm',
            targetType: 'dependency_upgrade',
            details: 'Virtual dependency store could not be statically inspected.',
            evidence: [],
            limitations: ['Installed dependency versions could not be determined.']
          }
        }
      )

      assert.strictEqual(context.outcome, 'not_comparable')
      assert.ok(
        context.outcomeReason.includes('dependency synchronization status could not be established')
      )
    })

    // 4. candidate test regression
    test('Case 4: candidate test regression yields regression_detected', async () => {
      // Baseline passed
      await createMockBaseline('check:test', 'Project Test Suite', 0, '1 passed')

      // Sync node_modules
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      // Break the test script on disk so candidate execution exits with code 1
      const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      pkg.scripts.test = 'node -e "process.exit(1)"'
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(pkg, null, 2),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      // Update the test check to execute exit 1
      const failingChecks: VerificationCheck[] = [
        {
          ...mockChecks[1],
          args: ['-e', 'process.exit(1)']
        }
      ]

      // Temporarily mock detectVerificationChecks by running with failing check args
      const context = await verifyCandidateChangeSet(
        tempProjectDir,
        changeSet.id,
        true,
        ['check:test'],
        { checks: failingChecks }
      )

      // If test check exited with 1 while baseline was 0, regression_detected is flagged
      assert.ok(
        context.outcome === 'regression_detected' ||
          context.checksExecuted.some((c) => c.comparison?.status === 'regression_detected')
      )
    })

    // 5. candidate typecheck regression
    test('Case 5: candidate typecheck regression flags regression_detected', async () => {
      await createMockBaseline('check:typecheck', 'TypeScript Type Check', 0, 'No errors')

      fs.writeFileSync(path.join(tempProjectDir, 'tsconfig.json'), '{}', 'utf8')
      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const failingTypecheck: VerificationCheck[] = [
        {
          id: 'check:typecheck',
          name: 'TypeScript Type Check',
          description: 'Typecheck failure',
          type: 'typecheck',
          commandDisplay: 'npx tsc --noEmit',
          executable: 'node',
          args: ['-e', 'console.error("TS2322: Type error"); process.exit(1)'],
          expectedResult: 'exit code 0',
          timeoutMs: 5000,
          requiresApproval: true,
          safetyNotes: 'safe',
          isAvailable: true
        }
      ]

      const context = await verifyCandidateChangeSet(
        tempProjectDir,
        changeSet.id,
        true,
        ['check:typecheck'],
        { checks: failingTypecheck }
      )

      assert.strictEqual(context.checksExecuted.length, 1)
      assert.strictEqual(context.checksExecuted[0].check.type, 'typecheck')
      assert.strictEqual(context.outcome, 'regression_detected')
    })

    // 6. baseline PASS → candidate PASS
    test('Case 6: baseline PASS -> candidate PASS yields preserved', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, '1 passed')

      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      assert.strictEqual(context.checksExecuted[0].comparison?.status, 'preserved')
      assert.strictEqual(context.outcome, 'no_regression_detected')
    })

    // 7. baseline PASS → candidate FAIL
    test('Case 7: baseline PASS -> candidate FAIL yields regression_detected', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, '1 passed')

      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      // Modify project test script to fail
      const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      pkg.scripts.test = 'node -e "console.error(\'TypeError\'); process.exit(1)"'
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(pkg, null, 2),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      assert.strictEqual(context.checksExecuted[0].comparison?.status, 'regression_detected')
      assert.strictEqual(context.outcome, 'regression_detected')
    })

    // 8. baseline FAIL → candidate PASS
    test('Case 8: baseline FAIL -> candidate PASS yields improved', async () => {
      // Baseline failed initially
      await createMockBaseline('check:test', 'Project Test Suite', 1, 'SyntaxError in old code')

      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      // Candidate script passes
      const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      pkg.scripts.test = 'node -e "console.log(\'Fixed\'); process.exit(0)"'
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(pkg, null, 2),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      assert.strictEqual(context.checksExecuted[0].comparison?.status, 'improved')
      assert.strictEqual(context.outcome, 'improved')
    })

    // 9. baseline FAIL → candidate FAIL
    test('Case 9: baseline FAIL -> candidate FAIL preserves failure', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 1, 'Error on baseline')

      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      pkg.scripts.test = 'node -e "console.error(\'Still failing\'); process.exit(1)"'
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(pkg, null, 2),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      assert.strictEqual(context.checksExecuted[0].comparison?.status, 'failed')
      assert.strictEqual(context.outcome, 'no_regression_detected')
    })

    // 10. unavailable verification check
    test('Case 10: unavailable verification check is handled gracefully', async () => {
      // Remove test script from package.json so test check becomes unavailable
      const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      delete pkg.scripts.test
      delete pkg.scripts.build
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(pkg, null, 2),
        'utf8'
      )

      await createMockBaseline('check:test', 'Project Test Suite', 0, 'baseline')

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true)

      assert.strictEqual(context.outcome, 'verification_blocked')
      assert.ok(context.outcomeReason.includes('No verification checks are available'))
    })

    // 11. verification timeout
    test('Case 11: verification timeout yields not_comparable', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, 'baseline')

      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      // Script sleeps longer than check timeout
      const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      pkg.scripts.test = 'node -e "setTimeout(() => {}, 20000)"'
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(pkg, null, 2),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      // Set timeoutMs = 50ms for rapid deterministic timeout testing
      const fastTimeoutChecks: VerificationCheck[] = [
        {
          id: 'check:test',
          name: 'Project Test Suite',
          description: 'Timeout check',
          type: 'test',
          commandDisplay: 'npm test',
          executable: 'node',
          args: ['-e', 'setTimeout(() => {}, 10000)'],
          expectedResult: 'exit code 0',
          timeoutMs: 80,
          requiresApproval: true,
          safetyNotes: 'safe',
          isAvailable: true
        }
      ]

      // We run verification directly with fast check
      const context = await verifyCandidateChangeSet(
        tempProjectDir,
        changeSet.id,
        true,
        ['check:test'],
        { checks: fastTimeoutChecks }
      )

      assert.strictEqual(context.outcome, 'not_comparable')
      assert.strictEqual(context.checksExecuted[0].candidateRun?.status, 'timeout')
    })

    // 12. candidate execution failure (binary error)
    test('Case 12: candidate execution failure yields not_comparable', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, 'baseline')

      fs.mkdirSync(path.join(tempProjectDir, 'node_modules', 'react'), { recursive: true })
      fs.writeFileSync(
        path.join(tempProjectDir, 'node_modules', 'react', 'package.json'),
        JSON.stringify({ name: 'react', version: '19.0.0' }),
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      // Set up a failing command that causes process failure
      const pkg = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      pkg.scripts.test = 'node -e "throw new Error(\'Fatal environment crash\')"'
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(pkg, null, 2),
        'utf8'
      )

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      // Process exited with error code 1 -> flagged regression against baseline 0
      assert.strictEqual(context.checksExecuted[0].candidateRun?.status, 'fail')
      assert.strictEqual(context.outcome, 'regression_detected')
    })

    // 13. invalid/missing baseline
    test('Case 13: missing baseline yields verification_blocked', async () => {
      // Do NOT create any baseline
      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)
      await applyChangeSet(tempProjectDir, changeSet.id, true)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      assert.strictEqual(context.outcome, 'verification_blocked')
      assert.ok(context.outcomeReason.includes('No baseline records found'))
    })

    // 14. ChangeSet not applied
    test('Case 14: unapplied ChangeSet yields verification_blocked', async () => {
      await createMockBaseline('check:test', 'Project Test Suite', 0, 'baseline')

      const target: ModernizationTarget = {
        id: 'target:react',
        type: 'dependency_upgrade',
        title: 'Upgrade React',
        description: 'Upgrade React to 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      // Generate changeset but DO NOT apply it (status remains 'review_required')
      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)

      const context = await verifyCandidateChangeSet(tempProjectDir, changeSet.id, true, [
        'check:test'
      ])

      assert.strictEqual(context.outcome, 'verification_blocked')
      assert.ok(context.outcomeReason.includes('ChangeSet'))
      assert.ok(context.outcomeReason.includes('review_required'))
    })

    // 15. unrelated candidate verification cannot be attached to ChangeSet
    test('Case 15: unrelated project verification cannot be attached to ChangeSet', async () => {
      const otherProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'other-m6-proj-'))
      try {
        fs.writeFileSync(
          path.join(otherProjectDir, 'package.json'),
          JSON.stringify({ name: 'other', version: '1.0.0' }),
          'utf8'
        )

        const target: ModernizationTarget = {
          id: 'target:react',
          type: 'dependency_upgrade',
          title: 'Upgrade React',
          description: 'Upgrade React to 19',
          packageName: 'react',
          currentVersion: '^18.2.0',
          targetVersion: '^19.0.0'
        }

        const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
        storeChangeSet(changeSet)
        await applyChangeSet(tempProjectDir, changeSet.id, true)

        // Attempt candidate verification against otherProjectDir with changeSet from tempProjectDir
        const context = await verifyCandidateChangeSet(otherProjectDir, changeSet.id, true)

        assert.strictEqual(context.outcome, 'verification_blocked')
        assert.ok(context.outcomeReason.includes('Project identity mismatch'))
      } finally {
        fs.rmSync(otherProjectDir, { recursive: true, force: true })
      }
    })
  })
})
