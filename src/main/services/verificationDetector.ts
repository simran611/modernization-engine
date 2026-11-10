import * as fs from 'fs'
import * as path from 'path'
import type { VerificationCheck } from '../../preload/index.d'

/**
 * Safely inspects a project root directory to determine recognized, controlled verification checks.
 *
 * Checks are never executed automatically; each check is assigned explicit parameters,
 * timeouts, and safety disclosures.
 */
export async function detectVerificationChecks(
  rootPath: string,
  options?: {
    configFiles?: string[]
    packageJson?: Record<string, unknown> | null
  }
): Promise<VerificationCheck[]> {
  let packageJson: Record<string, unknown> | null = options?.packageJson ?? null

  if (packageJson === null) {
    try {
      const raw = await fs.promises.readFile(path.join(rootPath, 'package.json'), 'utf8')
      packageJson = JSON.parse(raw)
    } catch {
      packageJson = null
    }
  }

  // Check tsconfig existence
  let hasTsConfig: boolean
  if (options?.configFiles) {
    hasTsConfig = options.configFiles.some((f) => {
      const base = path.basename(f).toLowerCase()
      return base === 'tsconfig.json' || base.startsWith('tsconfig.')
    })
  } else {
    try {
      await fs.promises.access(path.join(rootPath, 'tsconfig.json'), fs.constants.F_OK)
      hasTsConfig = true
    } catch {
      hasTsConfig = false
    }
  }

  // Check scripts in package.json
  const scripts =
    packageJson && typeof packageJson.scripts === 'object' && packageJson.scripts !== null
      ? (packageJson.scripts as Record<string, unknown>)
      : {}

  let hasTestScript = false
  let testScriptContent = ''
  if (typeof scripts.test === 'string') {
    const trimmed = scripts.test.trim().toLowerCase()
    // Ignore default npm placeholder
    if (!trimmed.includes('no test specified') && !trimmed.includes('exit 1')) {
      hasTestScript = true
      testScriptContent = scripts.test.trim()
    }
  }

  const hasBuildScript = typeof scripts.build === 'string' && scripts.build.trim().length > 0
  const buildScriptContent = hasBuildScript ? (scripts.build as string).trim() : ''

  const checks: VerificationCheck[] = [
    {
      id: 'check:typecheck',
      name: 'TypeScript Type Check',
      description:
        'Compiles the project with the TypeScript compiler in check-only mode (--noEmit) without writing output files.',
      type: 'typecheck',
      commandDisplay: 'npx tsc --noEmit',
      executable: 'npx',
      args: ['tsc', '--noEmit'],
      expectedResult: 'exit code 0 (no type errors)',
      timeoutMs: 45000,
      requiresApproval: true,
      safetyNotes:
        'Invokes project TypeScript compiler in check-only mode. Does not modify source files or generate output artifacts.',
      isAvailable: hasTsConfig,
      availabilityReason: hasTsConfig
        ? undefined
        : 'No tsconfig.json found in the selected project root'
    },
    {
      id: 'check:test',
      name: 'Project Test Suite',
      description: hasTestScript
        ? `Runs declared test script ("${testScriptContent}").`
        : 'Runs project test suite to verify observable assertion results.',
      type: 'test',
      commandDisplay: 'npm test',
      executable: 'npm',
      args: ['test'],
      expectedResult: 'exit code 0 (all test assertions pass)',
      timeoutMs: 60000,
      requiresApproval: true,
      safetyNotes:
        'Executes the repository test suite in a child process. Test suites may run user-defined code. User approval required.',
      isAvailable: hasTestScript,
      availabilityReason: hasTestScript
        ? undefined
        : 'No valid "test" script found in package.json (or only default npm placeholder found)'
    },
    {
      id: 'check:build',
      name: 'Project Build',
      description: hasBuildScript
        ? `Executes declared build script ("${buildScriptContent}").`
        : 'Executes the project build script to verify artifact generation.',
      type: 'build',
      commandDisplay: 'npm run build',
      executable: 'npm',
      args: ['run', 'build'],
      expectedResult: 'exit code 0 (clean compilation & bundling)',
      timeoutMs: 90000,
      requiresApproval: true,
      safetyNotes:
        'Executes project build script in a child process. May compile source files and write to build directories. User approval required.',
      isAvailable: hasBuildScript,
      availabilityReason: hasBuildScript
        ? undefined
        : 'No "build" script declared in package.json scripts'
    }
  ]

  return checks
}
