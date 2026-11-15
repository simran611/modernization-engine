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
  saveRecoveryRecord,
  loadRecoveryRecord
} from '../src/main/services/changeExecutor.ts'
import type { ProjectSummary, VerificationCheck, ModernizationTarget } from '../src/preload/index.d'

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
  })
})
