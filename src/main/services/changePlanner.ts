import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import type {
  ModernizationTarget,
  ProjectSummary,
  VerificationCheck,
  ProposedChange,
  ChangeSet
} from '../../preload/index.d'
import { isMajorUpgrade } from './migrationPlanner.ts'

/**
 * Validates and resolves a relative file path safely within the project root.
 * Strictly prevents directory traversal (../, absolute paths, UNC paths).
 */
export function resolveSafeProjectRelativePath(projectRoot: string, relativePath: string): string {
  if (!relativePath || typeof relativePath !== 'string') {
    throw new Error('Invalid path: empty or non-string path')
  }

  const normalizedRel = path.normalize(relativePath).replace(/\\/g, '/')

  // Reject directory traversal attempts and absolute paths
  if (
    normalizedRel.startsWith('../') ||
    normalizedRel === '..' ||
    normalizedRel.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalizedRel) ||
    normalizedRel.startsWith('//')
  ) {
    throw new Error(`Path security violation: '${relativePath}' attempts to escape project root`)
  }

  const resolved = path.resolve(projectRoot, normalizedRel)
  const rel = path.relative(projectRoot, resolved)

  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path security violation: '${relativePath}' resolves outside project root`)
  }

  return resolved
}

/**
 * Computes SHA-256 hex digest of string content.
 */
export function computeSha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex')
}

/**
 * Generates an exact unified diff representation between old and new text.
 */
export function generateUnifiedDiff(filePath: string, oldText: string, newText: string): string {
  if (oldText === newText) {
    return ''
  }

  const oldLines = oldText.split('\n')
  const newLines = newText.split('\n')

  // Find prefix matching lines
  let start = 0
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start++
  }

  // Find suffix matching lines
  let oldEnd = oldLines.length - 1
  let newEnd = newLines.length - 1
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--
    newEnd--
  }

  // Include up to 2 lines of surrounding context
  const contextBefore = Math.max(0, start - 2)
  const contextAfterOld = Math.min(oldLines.length - 1, oldEnd + 2)
  const contextAfterNew = Math.min(newLines.length - 1, newEnd + 2)

  const diffLines: string[] = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${contextBefore + 1},${contextAfterOld - contextBefore + 1} +${contextBefore + 1},${contextAfterNew - contextBefore + 1} @@`
  ]

  // Leading context
  for (let i = contextBefore; i < start; i++) {
    diffLines.push(` ${oldLines[i]}`)
  }

  // Removed lines
  for (let i = start; i <= oldEnd; i++) {
    diffLines.push(`-${oldLines[i]}`)
  }

  // Added lines
  for (let i = start; i <= newEnd; i++) {
    diffLines.push(`+${newLines[i]}`)
  }

  // Trailing context
  const trailingCount = Math.min(oldLines.length - 1 - oldEnd, 2)
  for (let i = 1; i <= trailingCount; i++) {
    diffLines.push(` ${oldLines[oldEnd + i]}`)
  }

  return diffLines.join('\n')
}

/**
 * Generates a deterministic, reviewable ChangeSet for a chosen modernization target.
 * Operates purely in memory; does NOT write to disk or modify project files.
 */
export async function generateChangeSet(
  projectRoot: string,
  project: ProjectSummary,
  target: ModernizationTarget,
  verificationChecks: VerificationCheck[]
): Promise<ChangeSet> {
  const changeSetId = `cs_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
  const availableChecks = verificationChecks.filter((c) => c.isAvailable).map((c) => c.id)

  const packageJsonPath = path.join(projectRoot, 'package.json')
  if (!fs.existsSync(packageJsonPath)) {
    return {
      id: changeSetId,
      projectId: project.name,
      projectName: project.name,
      projectPath: projectRoot,
      target,
      createdAt: Date.now(),
      status: 'review_required',
      supportStatus: 'unsupported',
      unsupportedReason:
        'package.json not found in project root. Cannot generate manifest modernization changeset.',
      changes: [],
      summary: {
        totalFiles: 0,
        totalOperations: 0,
        riskBreakdown: { high: 0, medium: 0, low: 0, unverified: 0 }
      }
    }
  }

  let originalRaw: string
  let pkgJson: Record<string, unknown>
  try {
    originalRaw = await fs.promises.readFile(packageJsonPath, 'utf8')
    pkgJson = JSON.parse(originalRaw)
  } catch (err) {
    return {
      id: changeSetId,
      projectId: project.name,
      projectName: project.name,
      projectPath: projectRoot,
      target,
      createdAt: Date.now(),
      status: 'review_required',
      supportStatus: 'unsupported',
      unsupportedReason: `Failed to parse package.json: ${err instanceof Error ? err.message : String(err)}`,
      changes: [],
      summary: {
        totalFiles: 0,
        totalOperations: 0,
        riskBreakdown: { high: 0, medium: 0, low: 0, unverified: 0 }
      }
    }
  }

  const originalContentHash = computeSha256(originalRaw)
  const changes: ProposedChange[] = []

  // -------------------------------------------------------------
  // Target Type A: Dependency Upgrade
  // -------------------------------------------------------------
  if (target.type === 'dependency_upgrade') {
    const pkgName = target.packageName || ''
    const dependencies = (pkgJson.dependencies as Record<string, string>) || {}
    const devDependencies = (pkgJson.devDependencies as Record<string, string>) || {}

    const isDep = Object.prototype.hasOwnProperty.call(dependencies, pkgName)
    const isDevDep = Object.prototype.hasOwnProperty.call(devDependencies, pkgName)

    if (!isDep && !isDevDep) {
      return {
        id: changeSetId,
        projectId: project.name,
        projectName: project.name,
        projectPath: projectRoot,
        target,
        createdAt: Date.now(),
        status: 'review_required',
        supportStatus: 'unsupported',
        unsupportedReason: `Package "${pkgName}" is not explicitly declared in package.json. Automatic manifest update is not supported for undeclared packages.`,
        changes: [],
        summary: {
          totalFiles: 0,
          totalOperations: 0,
          riskBreakdown: { high: 0, medium: 0, low: 0, unverified: 0 }
        }
      }
    }

    // Clone package.json structure for transformation
    const updatedPkgJson = JSON.parse(originalRaw)
    const isMajor = isMajorUpgrade(target.currentVersion, target.targetVersion)

    // Update target package
    if (isDep) {
      updatedPkgJson.dependencies[pkgName] = target.targetVersion
    } else {
      updatedPkgJson.devDependencies[pkgName] = target.targetVersion
    }

    // Handle coupled companion dependencies (e.g. React ecosystem)
    const companionUpdates: string[] = []
    if (pkgName === 'react') {
      if (updatedPkgJson.dependencies && updatedPkgJson.dependencies['react-dom']) {
        updatedPkgJson.dependencies['react-dom'] = target.targetVersion
        companionUpdates.push('react-dom')
      }
      if (updatedPkgJson.devDependencies && updatedPkgJson.devDependencies['@types/react']) {
        updatedPkgJson.devDependencies['@types/react'] = target.targetVersion
        companionUpdates.push('@types/react')
      }
      if (updatedPkgJson.devDependencies && updatedPkgJson.devDependencies['@types/react-dom']) {
        updatedPkgJson.devDependencies['@types/react-dom'] = target.targetVersion
        companionUpdates.push('@types/react-dom')
      }
    }

    const newRaw = JSON.stringify(updatedPkgJson, null, 2) + '\n'
    const resultingContentHash = computeSha256(newRaw)
    const diff = generateUnifiedDiff('package.json', originalRaw, newRaw)

    const evidence = [
      `package.json: "${pkgName}": "${target.currentVersion}" ➔ "${target.targetVersion}"`
    ]
    if (companionUpdates.length > 0) {
      evidence.push(`Coupled companion dependencies updated: ${companionUpdates.join(', ')}`)
    }

    changes.push({
      id: `change_dep_${pkgName}`,
      operation: 'dependency_version_update',
      filePath: 'package.json',
      description:
        `Update "${pkgName}" version from "${target.currentVersion}" to "${target.targetVersion}" in package.json` +
        (companionUpdates.length > 0
          ? ` (and coupled companion packages: ${companionUpdates.join(', ')})`
          : ''),
      reason: `Modernize declared version specification to ${target.targetVersion}`,
      originalContentHash,
      resultingContentHash,
      oldText: `"${pkgName}": "${target.currentVersion}"`,
      newText: `"${pkgName}": "${target.targetVersion}"`,
      diff,
      evidence,
      risk: isMajor ? 'HIGH' : 'MEDIUM',
      recommendedChecks: availableChecks.filter(
        (c) => c === 'check:typecheck' || c === 'check:test' || c === 'check:build'
      ),
      requiresApproval: true
    })
  }

  // -------------------------------------------------------------
  // Target Type B: Node.js Runtime Upgrade
  // -------------------------------------------------------------
  else if (target.type === 'runtime_upgrade') {
    const updatedPkgJson = JSON.parse(originalRaw)
    if (!updatedPkgJson.engines || typeof updatedPkgJson.engines !== 'object') {
      updatedPkgJson.engines = {}
    }

    const currentEngines = updatedPkgJson.engines.node || 'unspecified'
    const newEngineSpec =
      target.targetVersion.startsWith('>=') || target.targetVersion.startsWith('^')
        ? target.targetVersion
        : `>=${target.targetVersion}`

    updatedPkgJson.engines.node = newEngineSpec

    const newRaw = JSON.stringify(updatedPkgJson, null, 2) + '\n'
    const resultingContentHash = computeSha256(newRaw)
    const diff = generateUnifiedDiff('package.json', originalRaw, newRaw)

    changes.push({
      id: `change_runtime_engines_node`,
      operation: 'dependency_version_update',
      filePath: 'package.json',
      description: `Update engines.node specification from "${currentEngines}" to "${newEngineSpec}" in package.json`,
      reason: `Declare supported Node.js host runtime version (${newEngineSpec}) for reproducible installations`,
      originalContentHash,
      resultingContentHash,
      oldText: `"node": "${currentEngines}"`,
      newText: `"node": "${newEngineSpec}"`,
      diff,
      evidence: [`package.json: engines.node "${currentEngines}" ➔ "${newEngineSpec}"`],
      risk: 'MEDIUM',
      recommendedChecks: availableChecks,
      requiresApproval: true
    })
  }

  // -------------------------------------------------------------
  // Target Type C: Package Replacement
  // -------------------------------------------------------------
  else if (target.type === 'package_replacement') {
    const oldPkg = target.packageName || ''
    const newPkg = target.replacementPackage || target.targetVersion || ''

    if (!oldPkg || !newPkg) {
      return {
        id: changeSetId,
        projectId: project.name,
        projectName: project.name,
        projectPath: projectRoot,
        target,
        createdAt: Date.now(),
        status: 'review_required',
        supportStatus: 'unsupported',
        unsupportedReason:
          'Package replacement requires both a source packageName and a replacementPackage specification.',
        changes: [],
        summary: {
          totalFiles: 0,
          totalOperations: 0,
          riskBreakdown: { high: 0, medium: 0, low: 0, unverified: 0 }
        }
      }
    }

    const updatedPkgJson = JSON.parse(originalRaw)
    let found = false

    if (updatedPkgJson.dependencies && updatedPkgJson.dependencies[oldPkg]) {
      delete updatedPkgJson.dependencies[oldPkg]
      updatedPkgJson.dependencies[newPkg] =
        target.targetVersion.startsWith('^') || target.targetVersion.startsWith('~')
          ? target.targetVersion
          : `^${target.targetVersion}`
      found = true
    } else if (updatedPkgJson.devDependencies && updatedPkgJson.devDependencies[oldPkg]) {
      delete updatedPkgJson.devDependencies[oldPkg]
      updatedPkgJson.devDependencies[newPkg] =
        target.targetVersion.startsWith('^') || target.targetVersion.startsWith('~')
          ? target.targetVersion
          : `^${target.targetVersion}`
      found = true
    }

    if (!found) {
      return {
        id: changeSetId,
        projectId: project.name,
        projectName: project.name,
        projectPath: projectRoot,
        target,
        createdAt: Date.now(),
        status: 'review_required',
        supportStatus: 'unsupported',
        unsupportedReason: `Legacy package "${oldPkg}" is not declared in package.json. Cannot perform automated replacement.`,
        changes: [],
        summary: {
          totalFiles: 0,
          totalOperations: 0,
          riskBreakdown: { high: 0, medium: 0, low: 0, unverified: 0 }
        }
      }
    }

    const newRaw = JSON.stringify(updatedPkgJson, null, 2) + '\n'
    const resultingContentHash = computeSha256(newRaw)
    const diff = generateUnifiedDiff('package.json', originalRaw, newRaw)

    changes.push({
      id: `change_replace_${oldPkg}_with_${newPkg}`,
      operation: 'manifest_dependency_add',
      filePath: 'package.json',
      description: `Replace package.json dependency: remove "${oldPkg}" and add "${newPkg}": "${target.targetVersion}"`,
      reason: `Migrate from legacy library "${oldPkg}" to modern replacement "${newPkg}". Note: call-site refactoring must be performed separately.`,
      originalContentHash,
      resultingContentHash,
      oldText: `"${oldPkg}": "${target.currentVersion}"`,
      newText: `"${newPkg}": "${target.targetVersion}"`,
      diff,
      evidence: [
        `package.json: remove "${oldPkg}" (${target.currentVersion})`,
        `package.json: add "${newPkg}" (${target.targetVersion})`
      ],
      risk: 'HIGH',
      recommendedChecks: availableChecks.filter(
        (c) => c === 'check:typecheck' || c === 'check:test' || c === 'check:build'
      ),
      requiresApproval: true
    })
  }

  // Unsupported or unrecognized target
  else {
    return {
      id: changeSetId,
      projectId: project.name,
      projectName: project.name,
      projectPath: projectRoot,
      target,
      createdAt: Date.now(),
      status: 'review_required',
      supportStatus: 'unsupported',
      unsupportedReason: `Modernization target type "${(target as ModernizationTarget).type}" is not automatically supported for change application.`,
      changes: [],
      summary: {
        totalFiles: 0,
        totalOperations: 0,
        riskBreakdown: { high: 0, medium: 0, low: 0, unverified: 0 }
      }
    }
  }

  const uniqueFiles = new Set(changes.map((c) => c.filePath))
  const riskBreakdown = {
    high: changes.filter((c) => c.risk === 'HIGH').length,
    medium: changes.filter((c) => c.risk === 'MEDIUM').length,
    low: changes.filter((c) => c.risk === 'LOW').length,
    unverified: changes.filter((c) => c.risk === 'UNVERIFIED').length
  }

  return {
    id: changeSetId,
    projectId: project.name,
    projectName: project.name,
    projectPath: projectRoot,
    target,
    createdAt: Date.now(),
    status: 'review_required',
    supportStatus: changes.length > 0 ? 'supported' : 'unsupported',
    changes,
    lockfileNotice:
      'Lockfile may now be inconsistent with package.json. Dependency installation/update was intentionally not performed by the engine. Candidate verification may therefore require the user to synchronize dependencies externally (e.g. running "npm install" in terminal).',
    summary: {
      totalFiles: uniqueFiles.size,
      totalOperations: changes.length,
      riskBreakdown
    }
  }
}
