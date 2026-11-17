import * as fs from 'fs'
import * as path from 'path'
import { spawn } from 'child_process'
import type {
  ModernizationTarget,
  DependencySyncState,
  DependencySyncEvidence,
  DependencySyncResult
} from '../../preload/index.d'
import { checkSemverRange } from './compatibilityRules.ts'
import { resolveSafeExecutable, buildSanitizedEnvironment } from './verificationRunner.ts'

/**
 * Inspects the candidate project filesystem to deterministically establish
 * whether the installed dependency tree corresponds to the requested modernization target.
 */
export async function detectDependencySyncState(
  projectRoot: string,
  target: ModernizationTarget,
  packageManager: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'Unknown' = 'npm'
): Promise<DependencySyncState> {
  const normPM = packageManager === 'Unknown' ? 'npm' : packageManager

  // 1. Runtime specification upgrades (engines.node) do not require package installations
  if (target.type === 'runtime_upgrade') {
    return {
      status: 'not_required',
      packageManager: normPM,
      targetType: target.type,
      details: `Node.js runtime specification upgrade (${target.targetVersion}) affects engines metadata and does not require package installations.`,
      evidence: [
        {
          source: 'package.json',
          details: `engines.node configured for target ${target.targetVersion}`
        }
      ],
      limitations: [
        `Host environment Node.js binary must satisfy target engine specification (${target.targetVersion}).`
      ]
    }
  }

  // 2. Identify target package(s) to verify
  let targetPkg = ''
  if (target.type === 'dependency_upgrade') {
    targetPkg = target.packageName || ''
  } else if (target.type === 'package_replacement') {
    targetPkg = target.replacementPackage || target.targetVersion || ''
  }

  if (!targetPkg) {
    return {
      status: 'unknown',
      packageManager: normPM,
      targetType: target.type,
      details: 'Target package name is unspecified or could not be determined.',
      evidence: [],
      limitations: ['Cannot inspect dependency state without target package identifier.']
    }
  }

  // 3. Inspect project lockfile if present
  let lockfileVersion: string | null = null
  try {
    const pkgLockPath = path.join(projectRoot, 'package-lock.json')
    if (fs.existsSync(pkgLockPath)) {
      const lockRaw = await fs.promises.readFile(pkgLockPath, 'utf8')
      const lockJson = JSON.parse(lockRaw)
      if (lockJson.packages && lockJson.packages[`node_modules/${targetPkg}`]) {
        lockfileVersion = lockJson.packages[`node_modules/${targetPkg}`].version || null
      } else if (lockJson.dependencies && lockJson.dependencies[targetPkg]) {
        lockfileVersion = lockJson.dependencies[targetPkg].version || null
      }
    }
  } catch {
    // Lockfile inspection failure is non-fatal; proceed with node_modules inspection
  }

  const nodeModulesDir = path.join(projectRoot, 'node_modules')
  const pnpManifest = path.join(projectRoot, '.pnp.cjs')

  // 4. Handle missing node_modules directory
  if (!fs.existsSync(nodeModulesDir)) {
    if (fs.existsSync(pnpManifest)) {
      return {
        status: 'unknown',
        packageManager: normPM,
        targetType: target.type,
        details:
          "Project uses Yarn Plug'n'Play (.pnp.cjs). Dependency tree is stored in external virtual cache and cannot be verified via node_modules.",
        evidence: [
          {
            source: '.pnp.cjs',
            details: "Plug'n'Play configuration detected."
          }
        ],
        limitations: [
          'PnP dependency cache cannot be statically inspected without executing package manager hooks.'
        ],
        suggestedAction: `Ensure "${normPM} install" has been executed in the project directory.`
      }
    }

    return {
      status: 'not_synchronized',
      packageManager: normPM,
      targetType: target.type,
      details:
        'The "node_modules" directory does not exist on disk. Dependencies are not installed.',
      evidence: [
        {
          source: 'node_modules',
          details: 'Directory missing on disk.'
        }
      ],
      limitations: [
        'Verification checks (test, typecheck, build) cannot execute without installed dependencies.'
      ],
      suggestedAction: `Run "${normPM} install" in terminal to install candidate dependencies.`
    }
  }

  // 5. Inspect target package in node_modules
  const targetPkgJsonPath = path.join(nodeModulesDir, targetPkg, 'package.json')
  if (!fs.existsSync(targetPkgJsonPath)) {
    return {
      status: 'not_synchronized',
      packageManager: normPM,
      targetType: target.type,
      details: `Package "${targetPkg}" is not installed in node_modules.`,
      evidence: [
        {
          packageName: targetPkg,
          expectedVersion: target.targetVersion,
          installedVersion: null,
          lockfileVersion,
          source: `node_modules/${targetPkg}`,
          details: 'Package directory or package.json missing in node_modules.'
        }
      ],
      limitations: [
        `Candidate code referencing "${targetPkg}" will fail with module resolution errors.`
      ],
      suggestedAction: `Run "${normPM} install" to install modernized dependencies.`
    }
  }

  let installedVersion: string
  try {
    const raw = await fs.promises.readFile(targetPkgJsonPath, 'utf8')
    const parsed = JSON.parse(raw)
    installedVersion = String(parsed.version || '')
  } catch (err) {
    return {
      status: 'unknown',
      packageManager: normPM,
      targetType: target.type,
      details: `Failed to read or parse manifest for installed "${targetPkg}": ${err instanceof Error ? err.message : String(err)}`,
      evidence: [
        {
          packageName: targetPkg,
          source: `node_modules/${targetPkg}/package.json`,
          details: 'Read error encountered while verifying installed package.'
        }
      ],
      limitations: ['Cannot determine installed package version from disk.']
    }
  }

  const cleanTarget = target.targetVersion.replace(/^[~^>=<]+/, '').trim()
  const satisfiesTarget =
    checkSemverRange(installedVersion, target.targetVersion) ||
    installedVersion === cleanTarget ||
    (installedVersion.startsWith(cleanTarget) && cleanTarget.length > 0)

  const evidenceList: DependencySyncEvidence[] = [
    {
      packageName: targetPkg,
      expectedVersion: target.targetVersion,
      installedVersion,
      lockfileVersion,
      source: `node_modules/${targetPkg}/package.json`,
      details: satisfiesTarget
        ? `Installed version (${installedVersion}) satisfies target specification (${target.targetVersion}).`
        : `Installed version (${installedVersion}) does NOT satisfy target specification (${target.targetVersion}).`
    }
  ]

  // 6. If target is react, also check coupled companion dependencies if present
  let companionsSynced = true
  if (targetPkg === 'react') {
    const companions = ['react-dom', '@types/react', '@types/react-dom']
    for (const comp of companions) {
      const compJsonPath = path.join(nodeModulesDir, comp, 'package.json')
      if (fs.existsSync(compJsonPath)) {
        try {
          const compRaw = await fs.promises.readFile(compJsonPath, 'utf8')
          const compVer = String(JSON.parse(compRaw).version || '')
          const compMatches =
            checkSemverRange(compVer, target.targetVersion) ||
            compVer === cleanTarget ||
            (compVer.startsWith(cleanTarget) && cleanTarget.length > 0)

          evidenceList.push({
            packageName: comp,
            expectedVersion: target.targetVersion,
            installedVersion: compVer,
            source: `node_modules/${comp}/package.json`,
            details: compMatches
              ? `Companion package "${comp}" v${compVer} is synchronized.`
              : `Companion package "${comp}" v${compVer} does not match expected target specification ${target.targetVersion}.`
          })

          if (!compMatches) {
            companionsSynced = false
          }
        } catch {
          // ignore read error for optional companion
        }
      }
    }
  }

  if (satisfiesTarget && companionsSynced) {
    return {
      status: 'synchronized',
      packageManager: normPM,
      targetType: target.type,
      details: `Installed package "${targetPkg}" (v${installedVersion}) is synchronized with requested modernization target (${target.targetVersion}).`,
      evidence: evidenceList,
      limitations: [
        'Dependency synchronization is established by verifying installed package metadata in node_modules.'
      ]
    }
  }

  // Not synchronized
  return {
    status: 'not_synchronized',
    packageManager: normPM,
    targetType: target.type,
    details: `Installed version of "${targetPkg}" in node_modules is v${installedVersion}, but package.json requests ${target.targetVersion}. Dependency tree has not been synchronized.`,
    evidence: evidenceList,
    limitations: [
      `Observable verification checks will run against pre-modernization dependency binaries (v${installedVersion}) rather than the requested modernization (${target.targetVersion}).`
    ],
    suggestedAction: `Run "${normPM} install" in terminal to update node_modules to match package.json.`
  }
}

/**
 * Safely executes the project's detected package manager installation command
 * with explicit user approval, bounded execution, and no shell invocation.
 */
export async function executeDependencySync(
  projectRoot: string,
  packageManager: string,
  userApproved: boolean
): Promise<DependencySyncResult> {
  if (userApproved !== true) {
    return {
      success: false,
      packageManager,
      output: '',
      error:
        'Execution rejected: explicit user approval is strictly required before running package manager sync.'
    }
  }

  const rawPM = (packageManager || 'npm').toLowerCase().trim()
  const validPMs = new Set(['npm', 'pnpm', 'yarn', 'bun'])
  const normPM = validPMs.has(rawPM) ? rawPM : 'npm'

  let resolvedBin: string
  try {
    resolvedBin = resolveSafeExecutable(normPM)
  } catch (err) {
    return {
      success: false,
      packageManager: normPM,
      output: '',
      error: err instanceof Error ? err.message : String(err)
    }
  }

  return new Promise<DependencySyncResult>((resolve) => {
    const env = buildSanitizedEnvironment()
    let outputBuffer = ''
    let isSettled = false

    const comSpec = process.env['ComSpec'] || 'cmd.exe'
    const isCmd = process.platform === 'win32' && resolvedBin.toLowerCase().endsWith('.cmd')
    const spawnBin = isCmd ? comSpec : resolvedBin
    const spawnArgs = isCmd ? ['/d', '/s', '/c', resolvedBin, 'install'] : ['install']

    const child = spawn(spawnBin, spawnArgs, {
      cwd: projectRoot,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const timeoutTimer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 3000)
        resolve({
          success: false,
          packageManager: normPM,
          output: outputBuffer,
          error: `Dependency sync timed out after 120,000ms.`
        })
      }
    }, 120000)

    const appendOutput = (chunk: Buffer): void => {
      if (outputBuffer.length < 512 * 1024) {
        outputBuffer += chunk.toString('utf8')
      }
    }

    child.stdout?.on('data', appendOutput)
    child.stderr?.on('data', appendOutput)

    child.on('error', (err) => {
      if (!isSettled) {
        isSettled = true
        clearTimeout(timeoutTimer)
        resolve({
          success: false,
          packageManager: normPM,
          output: outputBuffer,
          error: `Process execution error: ${err.message}`
        })
      }
    })

    child.on('close', (code) => {
      if (!isSettled) {
        isSettled = true
        clearTimeout(timeoutTimer)
        resolve({
          success: code === 0,
          packageManager: normPM,
          output: outputBuffer,
          error: code === 0 ? undefined : `Package manager exited with non-zero code ${code}.`
        })
      }
    })
  })
}
