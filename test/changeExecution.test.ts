import { test, describe, beforeEach, afterEach } from 'node:test'
import * as assert from 'node:assert/strict'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  generateChangeSet,
  generateUnifiedDiff,
  computeSha256,
  resolveSafeProjectRelativePath
} from '../src/main/services/changePlanner.ts'
import {
  applyChangeSet,
  rollbackChangeSet,
  storeChangeSet,
  clearActiveChangeSets,
  setCustomRecoveryDirectory,
  loadRecoveryRecord
} from '../src/main/services/changeExecutor.ts'
import { inspectProject } from '../src/main/services/projectScanner.ts'
import { detectVerificationChecks } from '../src/main/services/verificationDetector.ts'
import { analyzeModernizationImpact } from '../src/main/services/migrationPlanner.ts'
import { compareBaselineAndCandidate } from '../src/main/services/verificationComparator.ts'
import {
  saveBaseline,
  loadHistory,
  setCustomStorageDirectory
} from '../src/main/services/verificationStorage.ts'
import type {
  ProjectSummary,
  VerificationCheck,
  ModernizationTarget,
  Baseline,
  CandidateRun
} from '../src/preload/index.d'

describe('Milestone 5: Controlled Modernization & Change Execution', () => {
  let tempProjectDir: string
  let tempRecoveryDir: string

  const mockChecks: VerificationCheck[] = [
    {
      id: 'check:typecheck',
      name: 'TypeScript Type Check',
      description: 'Run tsc',
      type: 'typecheck',
      commandDisplay: 'npx tsc --noEmit',
      executable: 'npx',
      args: ['tsc', '--noEmit'],
      expectedResult: 'exit code 0',
      timeoutMs: 45000,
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
      executable: 'npm',
      args: ['test'],
      expectedResult: 'exit code 0',
      timeoutMs: 60000,
      requiresApproval: true,
      safetyNotes: 'safe',
      isAvailable: true
    }
  ]

  const mockProject: ProjectSummary = {
    name: 'sample-project',
    path: '',
    projectType: 'Node.js (TypeScript)',
    framework: 'React',
    packageManager: 'npm',
    languages: [{ language: 'TypeScript', extension: '.tsx', fileCount: 3, percentage: 100 }],
    configFiles: ['package.json'],
    hasTests: true,
    testDetails: { hasTestScript: true, testFilesCount: 1, framework: 'vitest' },
    scanStats: { totalFilesScanned: 3, totalDirectoriesScanned: 1, scanTruncated: false }
  }

  beforeEach(() => {
    tempProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-m5-proj-'))
    tempRecoveryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'med-m5-rec-'))
    setCustomRecoveryDirectory(tempRecoveryDir)
    clearActiveChangeSets()
  })

  afterEach(() => {
    setCustomRecoveryDirectory(null)
    clearActiveChangeSets()
    try {
      fs.rmSync(tempProjectDir, { recursive: true, force: true })
      fs.rmSync(tempRecoveryDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  })

  describe('Path Security', () => {
    test('resolves safe relative path inside project root', () => {
      const resolved = resolveSafeProjectRelativePath(tempProjectDir, 'package.json')
      assert.strictEqual(resolved, path.join(tempProjectDir, 'package.json'))
    })

    test('rejects path traversal attempting to escape project root', () => {
      assert.throws(() => {
        resolveSafeProjectRelativePath(tempProjectDir, '../secret.txt')
      }, /Path security violation/)

      assert.throws(() => {
        resolveSafeProjectRelativePath(tempProjectDir, 'foo/../../secret.txt')
      }, /Path security violation/)
    })

    test('rejects absolute paths and invalid strings', () => {
      assert.throws(() => {
        resolveSafeProjectRelativePath(tempProjectDir, '/etc/passwd')
      }, /Path security violation/)

      assert.throws(() => {
        resolveSafeProjectRelativePath(tempProjectDir, 'C:\\Windows\\System32')
      }, /Path security violation/)

      assert.throws(() => {
        resolveSafeProjectRelativePath(tempProjectDir, '')
      }, /Invalid path/)
    })
  })

  describe('Unified Diff & Hash Generation', () => {
    test('computes deterministic SHA-256 digests', () => {
      const hash1 = computeSha256('hello world')
      const hash2 = computeSha256('hello world')
      const hash3 = computeSha256('hello world!')
      assert.strictEqual(hash1, hash2)
      assert.notStrictEqual(hash1, hash3)
      assert.strictEqual(hash1.length, 64)
    })

    test('generates unified diff with context lines', () => {
      const oldText = '{\n  "name": "app",\n  "version": "1.0.0"\n}\n'
      const newText = '{\n  "name": "app",\n  "version": "2.0.0"\n}\n'
      const diff = generateUnifiedDiff('package.json', oldText, newText)

      assert.ok(diff.includes('--- a/package.json'))
      assert.ok(diff.includes('+++ b/package.json'))
      assert.ok(diff.includes('-  "version": "1.0.0"'))
      assert.ok(diff.includes('+  "version": "2.0.0"'))
    })
  })

  describe('Change Planning', () => {
    test('generates dependency version update for React and coupled companions', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        dependencies: {
          react: '^18.2.0',
          'react-dom': '^18.2.0'
        },
        devDependencies: {
          '@types/react': '^18.2.0'
        }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:react-19',
        type: 'dependency_upgrade',
        title: 'Upgrade React to v19',
        description: 'Upgrade React to React 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)

      assert.strictEqual(changeSet.status, 'review_required')
      assert.strictEqual(changeSet.supportStatus, 'supported')
      assert.strictEqual(changeSet.changes.length, 1)

      const change = changeSet.changes[0]
      assert.strictEqual(change.filePath, 'package.json')
      assert.strictEqual(change.operation, 'dependency_version_update')
      assert.strictEqual(change.risk, 'HIGH')
      assert.ok(change.diff?.includes('"react": "^19.0.0"'))
      assert.ok(change.diff?.includes('"react-dom": "^19.0.0"'))
      assert.ok(change.diff?.includes('"@types/react": "^19.0.0"'))
      assert.ok(changeSet.lockfileNotice?.includes('Lockfile may now be inconsistent'))
    })

    test('generates Node.js runtime upgrade proposal for engines.node', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        engines: {
          node: '>=18.0.0'
        }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:node-22',
        type: 'runtime_upgrade',
        title: 'Migrate to Node 22',
        description: 'Upgrade runtime',
        currentVersion: '>=18.0.0',
        targetVersion: '22.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      assert.strictEqual(changeSet.status, 'review_required')
      assert.strictEqual(changeSet.supportStatus, 'supported')
      assert.strictEqual(changeSet.changes.length, 1)

      const change = changeSet.changes[0]
      assert.strictEqual(change.filePath, 'package.json')
      assert.ok(change.diff?.includes('"node": ">=22.0.0"'))
    })

    test('generates package replacement proposal (moment -> date-fns)', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        dependencies: {
          moment: '^2.29.4'
        }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:replace-moment',
        type: 'package_replacement',
        title: 'Replace Moment with date-fns',
        description: 'Replace package',
        packageName: 'moment',
        replacementPackage: 'date-fns',
        currentVersion: '^2.29.4',
        targetVersion: '^4.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      assert.strictEqual(changeSet.status, 'review_required')
      assert.strictEqual(changeSet.supportStatus, 'supported')
      assert.strictEqual(changeSet.changes.length, 1)

      const change = changeSet.changes[0]
      // console.log('DEBUG DIFF:\n', change.diff)
      assert.ok(change.diff?.includes('"date-fns": "^4.0.0"'))
      assert.ok(change.diff?.includes('moment'))
      assert.ok(!change.diff?.includes('+    "moment"') && !change.diff?.includes('+  "moment"'))
    })

    test('explicitly reports unsupported modernization target for undeclared package', async () => {
      const initialPkg = { name: 'sample-project', version: '1.0.0', dependencies: {} }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:unknown',
        type: 'dependency_upgrade',
        title: 'Upgrade Nonexistent',
        description: 'Upgrade package',
        packageName: 'nonexistent-pkg',
        currentVersion: '1.0.0',
        targetVersion: '2.0.0'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      assert.strictEqual(changeSet.supportStatus, 'unsupported')
      assert.ok(changeSet.unsupportedReason?.includes('is not explicitly declared'))
      assert.strictEqual(changeSet.changes.length, 0)
    })
  })

  describe('Approval Model & Safe Controlled Execution', () => {
    test('unapproved changeset cannot be applied', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        dependencies: { lodash: '^4.17.20' }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:lodash',
        type: 'dependency_upgrade',
        title: 'Upgrade lodash',
        description: 'Upgrade lodash',
        packageName: 'lodash',
        currentVersion: '^4.17.20',
        targetVersion: '^4.17.21'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)

      // Attempt apply without explicit approval
      const result = await applyChangeSet(tempProjectDir, changeSet.id, false)
      assert.strictEqual(result.success, false)
      assert.strictEqual(result.status, 'review_required')
      assert.ok(result.error?.includes('explicit user approval is required'))

      // Ensure package.json was not touched
      const onDisk = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      assert.strictEqual(onDisk.dependencies.lodash, '^4.17.20')
    })

    test('approved changeset applies changes atomically and creates recovery record', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        dependencies: { lodash: '^4.17.20' }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:lodash',
        type: 'dependency_upgrade',
        title: 'Upgrade lodash',
        description: 'Upgrade lodash',
        packageName: 'lodash',
        currentVersion: '^4.17.20',
        targetVersion: '^4.17.21'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)

      const result = await applyChangeSet(tempProjectDir, changeSet.id, true)
      assert.strictEqual(result.success, true)
      assert.strictEqual(result.status, 'applied')
      assert.strictEqual(result.candidateStatus, 'READY_FOR_VERIFICATION')
      assert.deepStrictEqual(result.modifiedFiles, ['package.json'])

      // Check package.json was modified on disk
      const onDisk = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      assert.strictEqual(onDisk.dependencies.lodash, '^4.17.21')

      // Check recovery record exists in user storage outside project
      const recovery = await loadRecoveryRecord(mockProject.name, changeSet.id)
      assert.ok(recovery)
      assert.strictEqual(recovery.files.length, 1)
      assert.ok(recovery.files[0].originalContent.includes('^4.17.20'))
    })

    test('already-applied changeset cannot be executed twice', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        dependencies: { lodash: '^4.17.20' }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:lodash',
        type: 'dependency_upgrade',
        title: 'Upgrade lodash',
        description: 'Upgrade lodash',
        packageName: 'lodash',
        currentVersion: '^4.17.20',
        targetVersion: '^4.17.21'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)

      await applyChangeSet(tempProjectDir, changeSet.id, true)

      // Second attempt
      const result2 = await applyChangeSet(tempProjectDir, changeSet.id, true)
      assert.strictEqual(result2.success, false)
      assert.ok(result2.error?.includes('has already been applied'))
    })
  })

  describe('Stale-File Protection', () => {
    test('rejects application and aborts if file was modified externally after proposal', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        dependencies: { lodash: '^4.17.20' }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:lodash',
        type: 'dependency_upgrade',
        title: 'Upgrade lodash',
        description: 'Upgrade lodash',
        packageName: 'lodash',
        currentVersion: '^4.17.20',
        targetVersion: '^4.17.21'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)

      // External edit occurs after proposal was generated!
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify({ ...initialPkg, description: 'Externally modified!' }, null, 2) + '\n',
        'utf8'
      )

      // Attempt to apply
      const result = await applyChangeSet(tempProjectDir, changeSet.id, true)
      assert.strictEqual(result.success, false)
      assert.strictEqual(result.status, 'failed')
      assert.ok(result.error?.includes('CHANGESET STALE'))
      assert.ok(result.staleConflicts && result.staleConflicts.length > 0)
      assert.strictEqual(result.staleConflicts[0].filePath, 'package.json')

      // Verify no overwrite occurred: external modification preserved
      const onDisk = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      assert.strictEqual(onDisk.description, 'Externally modified!')
    })
  })

  describe('Recovery & Safe Rollback', () => {
    test('rollback restores exact pre-modernization file content', async () => {
      const initialRaw =
        JSON.stringify(
          { name: 'sample-project', version: '1.0.0', dependencies: { lodash: '^4.17.20' } },
          null,
          2
        ) + '\n'
      fs.writeFileSync(path.join(tempProjectDir, 'package.json'), initialRaw, 'utf8')

      const target: ModernizationTarget = {
        id: 'target:lodash',
        type: 'dependency_upgrade',
        title: 'Upgrade lodash',
        description: 'Upgrade lodash',
        packageName: 'lodash',
        currentVersion: '^4.17.20',
        targetVersion: '^4.17.21'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)

      // Apply
      const applyResult = await applyChangeSet(tempProjectDir, changeSet.id, true)
      assert.strictEqual(applyResult.success, true)

      // Verify changed
      const modifiedRaw = fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8')
      assert.ok(modifiedRaw.includes('^4.17.21'))

      // Rollback
      const rollbackResult = await rollbackChangeSet(tempProjectDir, changeSet.id)
      assert.strictEqual(rollbackResult.success, true)
      assert.deepStrictEqual(rollbackResult.restoredFiles, ['package.json'])

      // Verify file is restored to exact initial raw state
      const restoredRaw = fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8')
      assert.strictEqual(restoredRaw, initialRaw)
    })

    test('rollback refuses if file was modified externally after modernization', async () => {
      const initialPkg = {
        name: 'sample-project',
        version: '1.0.0',
        dependencies: { lodash: '^4.17.20' }
      }
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(initialPkg, null, 2) + '\n',
        'utf8'
      )

      const target: ModernizationTarget = {
        id: 'target:lodash',
        type: 'dependency_upgrade',
        title: 'Upgrade lodash',
        description: 'Upgrade lodash',
        packageName: 'lodash',
        currentVersion: '^4.17.20',
        targetVersion: '^4.17.21'
      }

      const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
      storeChangeSet(changeSet)

      await applyChangeSet(tempProjectDir, changeSet.id, true)

      // User makes an edit AFTER modernization was applied!
      fs.writeFileSync(
        path.join(tempProjectDir, 'package.json'),
        JSON.stringify(
          {
            name: 'sample-project',
            version: '1.0.0',
            dependencies: { lodash: '^4.17.21' },
            scripts: { build: 'tsc' }
          },
          null,
          2
        ) + '\n',
        'utf8'
      )

      // Rollback should REFUSE to overwrite newer changes
      const rollbackResult = await rollbackChangeSet(tempProjectDir, changeSet.id)
      assert.strictEqual(rollbackResult.success, false)
      assert.ok(rollbackResult.error?.includes('Rollback refused'))
      assert.ok(rollbackResult.error?.includes('was modified externally after modernization'))

      // Verify external changes were NOT overwritten
      const onDisk = JSON.parse(fs.readFileSync(path.join(tempProjectDir, 'package.json'), 'utf8'))
      assert.ok(onDisk.scripts && onDisk.scripts.build === 'tsc')
    })

    test('project isolation: changeset for Project A cannot be applied to Project B', async () => {
      const otherProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'other-project-'))
      try {
        fs.writeFileSync(
          path.join(otherProjectDir, 'package.json'),
          JSON.stringify({ name: 'other', version: '1.0.0' }, null, 2),
          'utf8'
        )

        const initialPkg = {
          name: 'sample-project',
          version: '1.0.0',
          dependencies: { lodash: '^4.17.20' }
        }
        fs.writeFileSync(
          path.join(tempProjectDir, 'package.json'),
          JSON.stringify(initialPkg, null, 2) + '\n',
          'utf8'
        )

        const target: ModernizationTarget = {
          id: 'target:lodash',
          type: 'dependency_upgrade',
          title: 'Upgrade lodash',
          description: 'Upgrade lodash',
          packageName: 'lodash',
          currentVersion: '^4.17.20',
          targetVersion: '^4.17.21'
        }

        const changeSet = await generateChangeSet(tempProjectDir, mockProject, target, mockChecks)
        storeChangeSet(changeSet)

        // Attempt to apply changeSet to other project
        const result = await applyChangeSet(otherProjectDir, changeSet.id, true)
        assert.strictEqual(result.success, false)
        assert.ok(result.error?.includes('Project identity mismatch'))
      } finally {
        fs.rmSync(otherProjectDir, { recursive: true, force: true })
      }
    })
  })

  describe('Cross-Milestone Integration: Full E2E Pipeline (Milestones 1 to 5)', () => {
    let e2eProjectDir: string
    let e2eStorageDir: string
    let e2eRecoveryDir: string

    beforeEach(() => {
      e2eProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-project-'))
      e2eStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-storage-'))
      e2eRecoveryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-recovery-'))
      setCustomStorageDirectory(e2eStorageDir)
      setCustomRecoveryDirectory(e2eRecoveryDir)
      clearActiveChangeSets()

      // Create a realistic project structure:
      // package.json (React 18), tsconfig.json, src/App.tsx, src/components/Header.tsx, src/main.tsx
      fs.mkdirSync(path.join(e2eProjectDir, 'src', 'components'), { recursive: true })

      fs.writeFileSync(
        path.join(e2eProjectDir, 'package.json'),
        JSON.stringify(
          {
            name: 'e2e-modernization-app',
            version: '1.0.0',
            scripts: {
              test: 'node --test',
              build: 'tsc'
            },
            engines: {
              node: '>=18.0.0'
            },
            dependencies: {
              react: '^18.2.0',
              'react-dom': '^18.2.0'
            },
            devDependencies: {
              '@types/react': '^18.2.0',
              typescript: '^5.0.0'
            }
          },
          null,
          2
        ) + '\n',
        'utf8'
      )

      fs.writeFileSync(
        path.join(e2eProjectDir, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022' } }, null, 2),
        'utf8'
      )

      fs.writeFileSync(
        path.join(e2eProjectDir, 'src', 'components', 'Header.tsx'),
        'export function Header() { return "<h1>Header</h1>"; }\n',
        'utf8'
      )

      fs.writeFileSync(
        path.join(e2eProjectDir, 'src', 'App.tsx'),
        'import React from "react";\nimport { Header } from "./components/Header";\nexport function App() { return <div><Header /></div>; }\n',
        'utf8'
      )

      fs.writeFileSync(
        path.join(e2eProjectDir, 'src', 'main.tsx'),
        'import { App } from "./App";\nconsole.log(App);\n',
        'utf8'
      )
    })

    afterEach(() => {
      setCustomStorageDirectory(null)
      setCustomRecoveryDirectory(null)
      try {
        fs.rmSync(e2eProjectDir, { recursive: true, force: true })
        fs.rmSync(e2eStorageDir, { recursive: true, force: true })
        fs.rmSync(e2eRecoveryDir, { recursive: true, force: true })
      } catch {
        // cleanup ignore
      }
    })

    test('executes complete 15-stage workflow from discovery through verification and rollback', async () => {
      // 1. Stage 1: Project Discovery (Milestone 1)
      const projectSummary = await inspectProject(e2eProjectDir)
      assert.strictEqual(projectSummary.name, 'e2e-modernization-app')
      assert.strictEqual(projectSummary.projectType, 'Node.js (TypeScript)')
      assert.strictEqual(projectSummary.framework, 'React')
      assert.strictEqual(projectSummary.hasTests, true)
      assert.strictEqual(projectSummary.testDetails.hasTestScript, true)

      // 2. Stage 2: Dependency Inventory & Compatibility Analysis (Milestone 2)
      assert.ok(projectSummary.compatibilityReport)
      const inventory = projectSummary.compatibilityReport.inventory
      const deps = inventory.declaredDependencies.filter((d) => d.category === 'dependency')
      const devDeps = inventory.declaredDependencies.filter((d) => d.category === 'devDependency')
      assert.strictEqual(deps.length, 2)
      assert.strictEqual(devDeps.length, 2)
      const reactImport = inventory.externalImports.find((i) => i.packageName === 'react')
      assert.ok(reactImport)
      assert.strictEqual(reactImport.isDeclared, true)

      // 3. Stage 3: Verification Check Discovery (Milestone 3)
      const checks = await detectVerificationChecks(e2eProjectDir)
      const typecheck = checks.find((c) => c.id === 'check:typecheck')
      const testCheck = checks.find((c) => c.id === 'check:test')
      assert.ok(typecheck && typecheck.isAvailable)
      assert.ok(testCheck && testCheck.isAvailable)

      // 4. Stage 4: Baseline Capture & Immutability (Milestone 3)
      const baselineId = `baseline_${Date.now()}`
      const baseline: Baseline = {
        id: baselineId,
        checkId: 'check:test',
        checkName: 'Project Test Suite',
        checkType: 'test',
        commandDisplay: 'npm test',
        projectId: projectSummary.name,
        projectName: projectSummary.name,
        projectPath: e2eProjectDir,
        timestamp: Date.now(),
        exitCode: 0,
        status: 'pass',
        durationMs: 120,
        stdout: 'Tests: 1 passed, 1 total\nTime: 120ms',
        stderr: '',
        outputHash: computeSha256('Tests: 1 passed'),
        environment: {
          nodeVersion: '20.0.0',
          platform: 'win32',
          arch: 'x64',
          osRelease: '10.0.0'
        },
        isImmutable: true
      }
      await saveBaseline(e2eProjectDir, baseline)
      const historyAfterBaseline = await loadHistory(e2eProjectDir)
      assert.strictEqual(historyAfterBaseline.baselines.length, 1)
      assert.strictEqual(historyAfterBaseline.baselines[0].id, baselineId)

      // Baseline immutability: saving duplicate baseline ID fails
      await assert.rejects(async () => {
        await saveBaseline(e2eProjectDir, baseline)
      }, /already exists/)

      // 5. Stage 5: Modernization Target Selection & Impact Analysis (Milestone 4)
      const target: ModernizationTarget = {
        id: 'target:react-19',
        type: 'dependency_upgrade',
        title: 'Upgrade React to v19',
        description: 'Upgrade React to React 19',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const impactAnalysis = analyzeModernizationImpact(inventory, projectSummary, target, checks)
      assert.strictEqual(impactAnalysis.impact.target.packageName, 'react')
      // Direct imports include App.tsx
      assert.ok(impactAnalysis.impact.items.some((i) => i.target === 'src/App.tsx'))
      // Downstream dependents include main.tsx (via reverse graph: React -> App.tsx -> main.tsx)
      assert.ok(impactAnalysis.impact.items.some((i) => i.target === 'src/main.tsx'))
      // 7-step roadmap generated
      assert.strictEqual(impactAnalysis.plan.steps.length, 7)

      // 6. Stage 6: Deterministic ChangeSet Proposal Generation (Milestone 5)
      const changeSet = await generateChangeSet(e2eProjectDir, projectSummary, target, checks)
      storeChangeSet(changeSet)
      assert.strictEqual(changeSet.status, 'review_required')
      assert.strictEqual(changeSet.supportStatus, 'supported')
      assert.strictEqual(changeSet.changes.length, 1)
      const pkgChange = changeSet.changes[0]
      assert.strictEqual(pkgChange.filePath, 'package.json')
      assert.ok(pkgChange.diff?.includes('"react": "^19.0.0"'))
      assert.ok(pkgChange.diff?.includes('"react-dom": "^19.0.0"'))
      assert.ok(pkgChange.diff?.includes('"@types/react": "^19.0.0"'))
      assert.ok(changeSet.lockfileNotice?.includes('Lockfile'))

      // 7. Stage 7: Approval Enforcement (Milestone 5)
      // Attempting to apply without approval MUST fail and NOT modify files
      const unapprovedResult = await applyChangeSet(e2eProjectDir, changeSet.id, false)
      assert.strictEqual(unapprovedResult.success, false)
      assert.strictEqual(unapprovedResult.status, 'review_required')
      assert.ok(unapprovedResult.error?.includes('explicit user approval is required'))
      const unapprovedPkg = JSON.parse(
        fs.readFileSync(path.join(e2eProjectDir, 'package.json'), 'utf8')
      )
      assert.strictEqual(unapprovedPkg.dependencies.react, '^18.2.0')

      // 8. Stage 8: Controlled Approved Application (Milestone 5)
      const approvedResult = await applyChangeSet(e2eProjectDir, changeSet.id, true)
      assert.strictEqual(approvedResult.success, true)
      assert.strictEqual(approvedResult.candidateStatus, 'READY_FOR_VERIFICATION')
      assert.ok(approvedResult.recoveryRecordId)

      // File modified on disk
      const updatedPkg = JSON.parse(
        fs.readFileSync(path.join(e2eProjectDir, 'package.json'), 'utf8')
      )
      assert.strictEqual(updatedPkg.dependencies.react, '^19.0.0')
      assert.strictEqual(updatedPkg.dependencies['react-dom'], '^19.0.0')
      assert.strictEqual(updatedPkg.devDependencies['@types/react'], '^19.0.0')

      // 9. Stage 9: Candidate Verification & Baseline Comparison (Milestones 3 & 5)
      const candidateRun: CandidateRun = {
        id: `candidate_${Date.now()}`,
        baselineId: baseline.id,
        projectId: projectSummary.name,
        projectName: projectSummary.name,
        projectPath: e2eProjectDir,
        timestamp: Date.now(),
        checkId: 'check:test',
        checkName: 'Project Test Suite',
        checkType: 'test',
        commandDisplay: 'npm test',
        exitCode: 0,
        status: 'pass',
        durationMs: 125,
        stdout: 'Tests: 1 passed, 1 total\nTime: 125ms',
        stderr: '',
        outputHash: computeSha256('Tests: 1 passed'),
        environment: baseline.environment
      }
      const comparison = compareBaselineAndCandidate(baseline, candidateRun)
      assert.strictEqual(comparison.status, 'preserved')

      // 10. Stage 10: Safe Rollback (Milestone 5)
      const rollbackResult = await rollbackChangeSet(e2eProjectDir, changeSet.id)
      assert.strictEqual(rollbackResult.success, true)
      assert.deepStrictEqual(rollbackResult.restoredFiles, ['package.json'])

      // Verify package.json is faithfully restored to React 18
      const restoredPkg = JSON.parse(
        fs.readFileSync(path.join(e2eProjectDir, 'package.json'), 'utf8')
      )
      assert.strictEqual(restoredPkg.dependencies.react, '^18.2.0')
      assert.strictEqual(restoredPkg.dependencies['react-dom'], '^18.2.0')
      assert.strictEqual(restoredPkg.devDependencies['@types/react'], '^18.2.0')
    })
  })
})
