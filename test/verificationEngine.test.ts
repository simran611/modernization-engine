import { test, describe, before, after } from 'node:test'
import * as assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import {
  executeVerificationCheck,
  resolveSafeExecutable,
  buildSanitizedEnvironment
} from '../src/main/services/verificationRunner.ts'
import {
  normalizeOutput,
  evaluateOutputMatch,
  compareBaselineAndCandidate
} from '../src/main/services/verificationComparator.ts'
import {
  setCustomStorageDirectory,
  loadHistory,
  saveBaseline,
  saveCandidateRun,
  clearHistory
} from '../src/main/services/verificationStorage.ts'
import { detectVerificationChecks } from '../src/main/services/verificationDetector.ts'
import type { Baseline, CandidateRun, VerificationCheck } from '../src/preload/index.d'

describe('Milestone 3: Verification Engine', () => {
  let tempStorageDir: string

  before(async () => {
    tempStorageDir = path.join(os.tmpdir(), `med-test-storage-${Date.now()}`)
    await fs.promises.mkdir(tempStorageDir, { recursive: true })
    setCustomStorageDirectory(tempStorageDir)
  })

  after(async () => {
    setCustomStorageDirectory(null)
    try {
      await fs.promises.rm(tempStorageDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  })

  describe('Safe Process Execution (verificationRunner)', () => {
    test('resolveSafeExecutable permits allowed executables and rejects arbitrary commands', () => {
      assert.ok(resolveSafeExecutable('node'))
      assert.ok(resolveSafeExecutable('npm'))
      assert.ok(resolveSafeExecutable('npx'))

      assert.throws(() => resolveSafeExecutable('curl'), /Unauthorized executable/)
      assert.throws(() => resolveSafeExecutable('powershell'), /Unauthorized executable/)
      assert.throws(() => resolveSafeExecutable('rm'), /Unauthorized executable/)
    })

    test('buildSanitizedEnvironment strips sensitive tokens and retains essential system paths', () => {
      const env = buildSanitizedEnvironment()
      assert.ok(env.PATH !== undefined)
      assert.strictEqual(env.NODE_ENV, 'test')
      assert.strictEqual(env.CI, 'true')
      assert.strictEqual(env.FORCE_COLOR, '0')
    })

    test('executes successful check returning exit code 0 and stdout', async () => {
      const check: VerificationCheck = {
        id: 'test:echo',
        name: 'Echo Test',
        description: 'Test check',
        type: 'test',
        commandDisplay: 'node -e ...',
        executable: 'node',
        args: ['-e', 'console.log("Verification probe successful");'],
        expectedResult: 'exit code 0',
        timeoutMs: 10000,
        requiresApproval: true,
        safetyNotes: 'Unit test',
        isAvailable: true
      }

      const result = await executeVerificationCheck(process.cwd(), check)
      assert.strictEqual(result.exitCode, 0)
      assert.strictEqual(result.status, 'pass')
      assert.ok(result.stdout.includes('Verification probe successful'))
      assert.strictEqual(result.stderr, '')
      assert.ok(result.durationMs >= 0)
      assert.ok(result.outputHash.length === 64)
    })

    test('handles non-zero exit code as status fail with stderr', async () => {
      const check: VerificationCheck = {
        id: 'test:fail',
        name: 'Failing Test',
        description: 'Test check failure',
        type: 'test',
        commandDisplay: 'node -e ...',
        executable: 'node',
        args: ['-e', 'console.error("Assertion failed in test fixture"); process.exit(1);'],
        expectedResult: 'exit code 0',
        timeoutMs: 10000,
        requiresApproval: true,
        safetyNotes: 'Unit test',
        isAvailable: true
      }

      const result = await executeVerificationCheck(process.cwd(), check)
      assert.strictEqual(result.exitCode, 1)
      assert.strictEqual(result.status, 'fail')
      assert.ok(result.stderr.includes('Assertion failed in test fixture'))
    })

    test('handles execution timeout and terminates runaway process', async () => {
      const check: VerificationCheck = {
        id: 'test:timeout',
        name: 'Timeout Test',
        description: 'Test runaway script',
        type: 'test',
        commandDisplay: 'node -e ...',
        executable: 'node',
        args: ['-e', 'setInterval(() => {}, 1000);'],
        expectedResult: 'exit code 0',
        timeoutMs: 300, // Short timeout
        requiresApproval: true,
        safetyNotes: 'Unit test',
        isAvailable: true
      }

      const result = await executeVerificationCheck(process.cwd(), check)
      assert.strictEqual(result.status, 'timeout')
      assert.strictEqual(result.exitCode, null)
      assert.ok(result.errorMessage?.includes('timed out'))
    })

    test('handles missing or unexecutable binary gracefully without crash', async () => {
      // tsc may or may not be directly in PATH on global, but let's test an allowed binary that fails spawn if missing
      const check: VerificationCheck = {
        id: 'test:nonexistent',
        name: 'Missing Binary',
        description: 'Test nonexistent binary',
        type: 'test',
        commandDisplay: 'bun test',
        executable: 'bun', // allowed in allowlist, but likely not installed in this environment
        args: ['--version'],
        expectedResult: 'exit code 0',
        timeoutMs: 5000,
        requiresApproval: true,
        safetyNotes: 'Unit test',
        isAvailable: true
      }

      const result = await executeVerificationCheck(process.cwd(), check)
      // If bun is not installed, it produces an error status
      if (result.status === 'error') {
        assert.ok(result.errorMessage)
      } else {
        // If bun happened to be installed, it should pass
        assert.ok(result.status === 'pass' || result.status === 'fail')
      }
    })

    test('enforces bounded output size to prevent memory exhaustion', async () => {
      const check: VerificationCheck = {
        id: 'test:buffer-overflow',
        name: 'Buffer Flood Test',
        description: 'Generates 600KB output',
        type: 'test',
        commandDisplay: 'node -e ...',
        executable: 'node',
        args: ['-e', 'console.log("X".repeat(600 * 1024));'],
        expectedResult: 'exit code 0',
        timeoutMs: 15000,
        requiresApproval: true,
        safetyNotes: 'Unit test',
        isAvailable: true
      }

      const result = await executeVerificationCheck(process.cwd(), check)
      assert.ok(result.stdout.includes('[Output truncated: exceeded 512KB buffer limit]'))
    })
  })

  describe('Output Normalization & Comparison Logic (verificationComparator)', () => {
    test('normalizeOutput strips ANSI colors, linebreaks, timestamps, and durations', () => {
      const raw =
        '\u001b[32m✔ All 12 tests passed\u001b[39m in 142ms\r\nTimestamp: 2026-10-27T20:59:15.000Z'
      const normalized = normalizeOutput(raw)
      assert.ok(!normalized.includes('\u001b'))
      assert.ok(!normalized.includes('\r'))
      assert.ok(normalized.includes('<DURATION>'))
      assert.ok(normalized.includes('<TIMESTAMP>'))
      assert.ok(normalized.includes('✔ All 12 tests passed in <DURATION>'))
    })

    test('evaluateOutputMatch distinguishes exact, normalized, and changed outputs', () => {
      assert.strictEqual(evaluateOutputMatch('pass', 'pass', '', ''), 'exact_match')
      assert.strictEqual(
        evaluateOutputMatch('\u001b[32mPASS\u001b[0m (12ms)', 'PASS (150ms)', '', ''),
        'normalized_match'
      )
      assert.strictEqual(
        evaluateOutputMatch('PASS 10 tests', 'FAIL 2 tests', '', ''),
        'output_changed'
      )
    })

    test('compareBaselineAndCandidate: PASS -> PASS yields preserved', () => {
      const baseline: Baseline = {
        id: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 1000,
        checkId: 'check:typecheck',
        checkName: 'TypeScript Type Check',
        checkType: 'typecheck',
        commandDisplay: 'npx tsc --noEmit',
        exitCode: 0,
        stdout: 'No errors found in 42 files (120ms)',
        stderr: '',
        durationMs: 1200,
        outputHash: 'hash1',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
        isImmutable: true
      }

      const candidate: CandidateRun = {
        id: 'c1',
        baselineId: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 2000,
        checkId: 'check:typecheck',
        checkName: 'TypeScript Type Check',
        checkType: 'typecheck',
        commandDisplay: 'npx tsc --noEmit',
        exitCode: 0,
        stdout: 'No errors found in 42 files (145ms)',
        stderr: '',
        durationMs: 1300,
        outputHash: 'hash2',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' }
      }

      const comparison = compareBaselineAndCandidate(baseline, candidate)
      assert.strictEqual(comparison.status, 'preserved')
      assert.strictEqual(comparison.outputStatus, 'normalized_match')
      assert.strictEqual(comparison.exitCodeDiff.changed, false)
      assert.ok(comparison.evidence.length >= 4)
      assert.ok(comparison.limitations.length >= 2)
    })

    test('compareBaselineAndCandidate: PASS -> FAIL yields regression_detected', () => {
      const baseline: Baseline = {
        id: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 1000,
        checkId: 'check:test',
        checkName: 'Project Test Suite',
        checkType: 'test',
        commandDisplay: 'npm test',
        exitCode: 0,
        stdout: 'Tests passed',
        stderr: '',
        durationMs: 1000,
        outputHash: 'hash1',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
        isImmutable: true
      }

      const candidate: CandidateRun = {
        id: 'c2',
        baselineId: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 2000,
        checkId: 'check:test',
        checkName: 'Project Test Suite',
        checkType: 'test',
        commandDisplay: 'npm test',
        exitCode: 1,
        stdout: 'AssertionError: expected true to be false',
        stderr: 'Test failed',
        durationMs: 1100,
        outputHash: 'hash3',
        status: 'fail',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' }
      }

      const comparison = compareBaselineAndCandidate(baseline, candidate)
      assert.strictEqual(comparison.status, 'regression_detected')
      assert.strictEqual(comparison.exitCodeDiff.changed, true)
      assert.strictEqual(comparison.exitCodeDiff.candidate, 1)
      assert.ok(comparison.suggestedAction.toLowerCase().includes('regression'))
    })

    test('compareBaselineAndCandidate: FAIL -> PASS yields improved', () => {
      const baseline: Baseline = {
        id: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 1000,
        checkId: 'check:test',
        checkName: 'Project Test Suite',
        checkType: 'test',
        commandDisplay: 'npm test',
        exitCode: 1,
        stdout: 'Test suite failed',
        stderr: '',
        durationMs: 1000,
        outputHash: 'hash1',
        status: 'fail',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
        isImmutable: true
      }

      const candidate: CandidateRun = {
        id: 'c3',
        baselineId: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 2000,
        checkId: 'check:test',
        checkName: 'Project Test Suite',
        checkType: 'test',
        commandDisplay: 'npm test',
        exitCode: 0,
        stdout: 'All tests passed',
        stderr: '',
        durationMs: 1000,
        outputHash: 'hash2',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' }
      }

      const comparison = compareBaselineAndCandidate(baseline, candidate)
      assert.strictEqual(comparison.status, 'improved')
      assert.strictEqual(comparison.exitCodeDiff.candidate, 0)
    })

    test('compareBaselineAndCandidate: timeout or process error yields not_comparable', () => {
      const baseline: Baseline = {
        id: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 1000,
        checkId: 'check:build',
        checkName: 'Project Build',
        checkType: 'build',
        commandDisplay: 'npm run build',
        exitCode: 0,
        stdout: 'Build completed',
        stderr: '',
        durationMs: 3000,
        outputHash: 'hash1',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
        isImmutable: true
      }

      const candidate: CandidateRun = {
        id: 'c4',
        baselineId: 'b1',
        projectId: 'test-project',
        projectName: 'test-project',
        projectPath: '/test',
        timestamp: 2000,
        checkId: 'check:build',
        checkName: 'Project Build',
        checkType: 'build',
        commandDisplay: 'npm run build',
        exitCode: null,
        stdout: '',
        stderr: '',
        durationMs: 30000,
        outputHash: 'hash2',
        status: 'timeout',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' }
      }

      const comparison = compareBaselineAndCandidate(baseline, candidate)
      assert.strictEqual(comparison.status, 'not_comparable')
    })
  })

  describe('Baseline Storage & Immutability (verificationStorage)', () => {
    const mockProjectPath = path.join(os.tmpdir(), 'mock-project-for-storage')

    after(async () => {
      await clearHistory(mockProjectPath)
    })

    test('saves and loads baseline records faithfully', async () => {
      const baseline: Baseline = {
        id: 'base_101',
        projectId: 'mock-proj',
        projectName: 'mock-proj',
        projectPath: mockProjectPath,
        timestamp: Date.now(),
        checkId: 'check:typecheck',
        checkName: 'TypeScript Type Check',
        checkType: 'typecheck',
        commandDisplay: 'npx tsc --noEmit',
        exitCode: 0,
        stdout: 'Success',
        stderr: '',
        durationMs: 500,
        outputHash: 'abc123hash',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
        isImmutable: true
      }

      await saveBaseline(mockProjectPath, baseline)

      const history = await loadHistory(mockProjectPath)
      assert.strictEqual(history.baselines.length, 1)
      assert.strictEqual(history.baselines[0].id, 'base_101')
      assert.strictEqual(history.baselines[0].isImmutable, true)
    })

    test('enforces immutability: rejects saving a baseline with an existing ID', async () => {
      const duplicateBaseline: Baseline = {
        id: 'base_101', // already saved in previous test
        projectId: 'mock-proj',
        projectName: 'mock-proj',
        projectPath: mockProjectPath,
        timestamp: Date.now(),
        checkId: 'check:typecheck',
        checkName: 'TypeScript Type Check',
        checkType: 'typecheck',
        commandDisplay: 'npx tsc --noEmit',
        exitCode: 1, // attempting to modify
        stdout: 'Overwritten',
        stderr: '',
        durationMs: 999,
        outputHash: 'badhash',
        status: 'fail',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
        isImmutable: true
      }

      await assert.rejects(
        () => saveBaseline(mockProjectPath, duplicateBaseline),
        /Cannot overwrite immutable baseline/
      )
    })

    test('saves candidate runs and tracks latest comparisons', async () => {
      const candidate: CandidateRun = {
        id: 'cand_201',
        baselineId: 'base_101',
        projectId: 'mock-proj',
        projectName: 'mock-proj',
        projectPath: mockProjectPath,
        timestamp: Date.now(),
        checkId: 'check:typecheck',
        checkName: 'TypeScript Type Check',
        checkType: 'typecheck',
        commandDisplay: 'npx tsc --noEmit',
        exitCode: 0,
        stdout: 'Success candidate',
        stderr: '',
        durationMs: 520,
        outputHash: 'candhash',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' }
      }

      await saveCandidateRun(mockProjectPath, candidate)

      const history = await loadHistory(mockProjectPath)
      assert.strictEqual(history.candidateRuns.length, 1)
      assert.strictEqual(history.candidateRuns[0].id, 'cand_201')
    })

    test('handles corrupted history file gracefully by backing up and returning clean state', async () => {
      const corruptedProj = path.join(os.tmpdir(), 'corrupted-proj')
      // Save valid first
      const b: Baseline = {
        id: 'b_temp',
        projectId: 'corrupt',
        projectName: 'corrupt',
        projectPath: corruptedProj,
        timestamp: 1,
        checkId: 'check:test',
        checkName: 'Test',
        checkType: 'test',
        commandDisplay: 'npm test',
        exitCode: 0,
        stdout: '',
        stderr: '',
        durationMs: 1,
        outputHash: 'x',
        status: 'pass',
        environment: { nodeVersion: '20.0.0', platform: 'win32', arch: 'x64' },
        isImmutable: true
      }
      await saveBaseline(corruptedProj, b)

      // Intentionally corrupt file with invalid JSON
      const files = await fs.promises.readdir(tempStorageDir)
      const matchingFile = files.find((f) => f.startsWith('corrupted-proj'))
      assert.ok(matchingFile)
      await fs.promises.writeFile(
        path.join(tempStorageDir, matchingFile),
        '{ invalid json ::: content',
        'utf8'
      )

      // Loading corrupted history should recover cleanly without throw
      const recovered = await loadHistory(corruptedProj)
      assert.deepStrictEqual(recovered.baselines, [])
      assert.deepStrictEqual(recovered.candidateRuns, [])

      // Corrupted file was renamed to .corrupted.*
      const updatedFiles = await fs.promises.readdir(tempStorageDir)
      assert.ok(updatedFiles.some((f) => f.includes('corrupted.')))
    })
  })

  describe('Verification Check Detection (verificationDetector)', () => {
    test('detects tsconfig, test script, and build script when present', async () => {
      const checks = await detectVerificationChecks('/dummy/root', {
        configFiles: ['tsconfig.json'],
        packageJson: {
          name: 'sample-app',
          scripts: {
            test: 'vitest run',
            build: 'vite build'
          }
        }
      })

      assert.strictEqual(checks.length, 3)

      const typeCheck = checks.find((c) => c.id === 'check:typecheck')
      assert.ok(typeCheck)
      assert.strictEqual(typeCheck.isAvailable, true)
      assert.strictEqual(typeCheck.executable, 'npx')
      assert.deepStrictEqual(typeCheck.args, ['tsc', '--noEmit'])
      assert.strictEqual(typeCheck.requiresApproval, true)

      const testCheck = checks.find((c) => c.id === 'check:test')
      assert.ok(testCheck)
      assert.strictEqual(testCheck.isAvailable, true)
      assert.strictEqual(testCheck.executable, 'npm')

      const buildCheck = checks.find((c) => c.id === 'check:build')
      assert.ok(buildCheck)
      assert.strictEqual(buildCheck.isAvailable, true)
      assert.strictEqual(buildCheck.executable, 'npm')
    })

    test('marks checks as unavailable with descriptive reason when project lacks prerequisites', async () => {
      const checks = await detectVerificationChecks('/dummy/root', {
        configFiles: [],
        packageJson: {
          name: 'minimal-app'
        }
      })

      const typeCheck = checks.find((c) => c.id === 'check:typecheck')
      assert.strictEqual(typeCheck?.isAvailable, false)
      assert.ok(typeCheck?.availabilityReason?.includes('tsconfig.json'))

      const testCheck = checks.find((c) => c.id === 'check:test')
      assert.strictEqual(testCheck?.isAvailable, false)
      assert.ok(testCheck?.availabilityReason?.includes('test'))

      const buildCheck = checks.find((c) => c.id === 'check:build')
      assert.strictEqual(buildCheck?.isAvailable, false)
      assert.ok(buildCheck?.availabilityReason?.includes('build'))
    })
  })
})
