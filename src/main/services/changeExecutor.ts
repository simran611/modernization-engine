import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { createRequire } from 'module'
import type {
  ChangeSet,
  ChangeExecutionResult,
  RollbackResult,
  RecoveryRecord,
  FileChangeRecord
} from '../../preload/index.d'
import { resolveSafeProjectRelativePath, computeSha256 } from './changePlanner.ts'

const req = createRequire(import.meta.url)

function getElectronApp(): { getPath(name: string): string } | null {
  try {
    const electron = req('electron')
    return electron && typeof electron.app?.getPath === 'function' ? electron.app : null
  } catch {
    return null
  }
}

let customRecoveryDir: string | null = null

/**
 * Sets a custom recovery storage directory (primarily for testing).
 */
export function setCustomRecoveryDirectory(dir: string | null): void {
  customRecoveryDir = dir
}

/**
 * Returns the directory used for recovery records outside the project repository.
 */
export function getRecoveryDirectory(): string {
  if (customRecoveryDir) {
    return customRecoveryDir
  }

  try {
    const electronApp = getElectronApp()
    if (electronApp && typeof electronApp.getPath === 'function') {
      return path.join(electronApp.getPath('userData'), 'recovery-records')
    }
  } catch {
    // Headless or test environment fallback
  }

  return path.join(os.tmpdir(), 'modernization-engine', 'recovery-records')
}

function getRecoveryFilePath(projectId: string, changeSetId: string): string {
  const safeProj = projectId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const safeId = changeSetId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(getRecoveryDirectory(), `${safeProj}_${safeId}.recovery.json`)
}

// In-memory active changesets
const activeChangeSets = new Map<string, ChangeSet>()
let latestActiveChangeSetId: string | null = null

export function storeChangeSet(changeSet: ChangeSet): void {
  activeChangeSets.set(changeSet.id, changeSet)
  latestActiveChangeSetId = changeSet.id
}

export function getChangeSet(changeSetId: string): ChangeSet | undefined {
  return activeChangeSets.get(changeSetId)
}

export function getLatestActiveChangeSet(): ChangeSet | null {
  if (!latestActiveChangeSetId) return null
  return activeChangeSets.get(latestActiveChangeSetId) || null
}

export function clearActiveChangeSets(): void {
  activeChangeSets.clear()
  latestActiveChangeSetId = null
}

/**
 * Saves an immutable recovery record to application storage outside the project repo.
 */
export async function saveRecoveryRecord(record: RecoveryRecord): Promise<void> {
  const recoveryDir = getRecoveryDirectory()
  await fs.promises.mkdir(recoveryDir, { recursive: true })
  const filePath = getRecoveryFilePath(record.projectId, record.changeSetId)
  await fs.promises.writeFile(filePath, JSON.stringify(record, null, 2) + '\n', 'utf8')
}

/**
 * Loads a recovery record by changeSetId.
 */
export async function loadRecoveryRecord(
  projectId: string,
  changeSetId: string
): Promise<RecoveryRecord | null> {
  const filePath = getRecoveryFilePath(projectId, changeSetId)
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8')
    return JSON.parse(raw) as RecoveryRecord
  } catch {
    return null
  }
}

/**
 * Applies an approved ChangeSet in a strictly controlled, atomic transaction:
 * 1. Verifies explicit approval and pre-conditions.
 * 2. Checks stale-file hashes against disk.
 * 3. Creates an immutable recovery record in userData storage.
 * 4. Applies changes with atomic rollback if any write fails.
 */
export async function applyChangeSet(
  projectRoot: string,
  changeSetId: string,
  approvedByRenderer: boolean
): Promise<ChangeExecutionResult> {
  const changeSet = activeChangeSets.get(changeSetId)
  if (!changeSet) {
    return {
      success: false,
      changeSetId,
      status: 'failed',
      modifiedFiles: [],
      candidateStatus: 'MODIFICATION_FAILED',
      error: `ChangeSet "${changeSetId}" not found in active session memory.`,
      guidance: 'Regenerate the modernization proposal before attempting to apply.'
    }
  }

  // Pre-condition 1: Explicit approval check
  if (!approvedByRenderer) {
    return {
      success: false,
      changeSetId,
      status: 'review_required',
      modifiedFiles: [],
      candidateStatus: 'MODIFICATION_FAILED',
      error: 'Cannot apply changeset: explicit user approval is required.',
      guidance: 'Review the exact diff and click "Approve & Apply" to proceed.'
    }
  }

  // Pre-condition 2: Prevent duplicate application
  if (changeSet.status === 'applied') {
    return {
      success: false,
      changeSetId,
      status: 'applied',
      modifiedFiles: changeSet.changes.map((c) => c.filePath),
      candidateStatus: 'READY_FOR_VERIFICATION',
      error: `ChangeSet "${changeSetId}" has already been applied.`,
      guidance: 'Project is already in candidate state. Run Behavioral Verification.'
    }
  }

  // Pre-condition 3: Project identity match
  const normalizedRoot = path.resolve(projectRoot)
  const normalizedChangeRoot = path.resolve(changeSet.projectPath)
  if (normalizedRoot !== normalizedChangeRoot) {
    return {
      success: false,
      changeSetId,
      status: 'failed',
      modifiedFiles: [],
      candidateStatus: 'MODIFICATION_FAILED',
      error: 'Project identity mismatch between changeset and active project root.',
      guidance: 'Reselect your project and regenerate the proposal.'
    }
  }

  // Pre-condition 4: Path safety & Stale-file verification across ALL changes
  const staleConflicts: Array<{
    filePath: string
    expectedHash: string
    currentHash: string
  }> = []

  const filePayloads: Array<{
    relativeFilePath: string
    absoluteFilePath: string
    originalContent: string
    newContent: string
    originalHash: string
    resultingHash: string
  }> = []

  for (const change of changeSet.changes) {
    let absPath: string
    try {
      absPath = resolveSafeProjectRelativePath(projectRoot, change.filePath)
    } catch (pathErr) {
      return {
        success: false,
        changeSetId,
        status: 'failed',
        modifiedFiles: [],
        candidateStatus: 'MODIFICATION_FAILED',
        error: pathErr instanceof Error ? pathErr.message : String(pathErr),
        guidance: 'Change proposal contains unsafe filesystem path.'
      }
    }

    if (!fs.existsSync(absPath)) {
      staleConflicts.push({
        filePath: change.filePath,
        expectedHash: change.originalContentHash,
        currentHash: 'MISSING_ON_DISK'
      })
      continue
    }

    const currentRaw = await fs.promises.readFile(absPath, 'utf8')
    const currentHash = computeSha256(currentRaw)

    if (currentHash !== change.originalContentHash) {
      staleConflicts.push({
        filePath: change.filePath,
        expectedHash: change.originalContentHash,
        currentHash
      })
    } else {
      // Re-apply change logic to get target content
      let newRaw: string
      if (change.filePath === 'package.json') {
        const pkg = JSON.parse(currentRaw)
        if (changeSet.target.type === 'dependency_upgrade') {
          const pkgName = changeSet.target.packageName || ''
          if (pkg.dependencies && pkg.dependencies[pkgName]) {
            pkg.dependencies[pkgName] = changeSet.target.targetVersion
          } else if (pkg.devDependencies && pkg.devDependencies[pkgName]) {
            pkg.devDependencies[pkgName] = changeSet.target.targetVersion
          }
          if (pkgName === 'react') {
            if (pkg.dependencies && pkg.dependencies['react-dom']) {
              pkg.dependencies['react-dom'] = changeSet.target.targetVersion
            }
            if (pkg.devDependencies && pkg.devDependencies['@types/react']) {
              pkg.devDependencies['@types/react'] = changeSet.target.targetVersion
            }
            if (pkg.devDependencies && pkg.devDependencies['@types/react-dom']) {
              pkg.devDependencies['@types/react-dom'] = changeSet.target.targetVersion
            }
          }
        } else if (changeSet.target.type === 'runtime_upgrade') {
          if (!pkg.engines || typeof pkg.engines !== 'object') {
            pkg.engines = {}
          }
          pkg.engines.node = changeSet.target.targetVersion.startsWith('>=')
            ? changeSet.target.targetVersion
            : `>=${changeSet.target.targetVersion}`
        } else if (changeSet.target.type === 'package_replacement') {
          const oldPkg = changeSet.target.packageName || ''
          const newPkg = changeSet.target.replacementPackage || changeSet.target.targetVersion || ''
          if (pkg.dependencies && pkg.dependencies[oldPkg]) {
            delete pkg.dependencies[oldPkg]
            pkg.dependencies[newPkg] = changeSet.target.targetVersion.startsWith('^')
              ? changeSet.target.targetVersion
              : `^${changeSet.target.targetVersion}`
          } else if (pkg.devDependencies && pkg.devDependencies[oldPkg]) {
            delete pkg.devDependencies[oldPkg]
            pkg.devDependencies[newPkg] = changeSet.target.targetVersion.startsWith('^')
              ? changeSet.target.targetVersion
              : `^${changeSet.target.targetVersion}`
          }
        }
        newRaw = JSON.stringify(pkg, null, 2) + '\n'
      } else {
        newRaw = change.newText || currentRaw
      }

      filePayloads.push({
        relativeFilePath: change.filePath,
        absoluteFilePath: absPath,
        originalContent: currentRaw,
        newContent: newRaw,
        originalHash: currentHash,
        resultingHash: computeSha256(newRaw)
      })
    }
  }

  // Stale-file check failure
  if (staleConflicts.length > 0) {
    changeSet.status = 'failed'
    return {
      success: false,
      changeSetId,
      status: 'failed',
      modifiedFiles: [],
      candidateStatus: 'MODIFICATION_FAILED',
      staleConflicts,
      error: `CHANGESET STALE: One or more files changed on disk after proposal generation. No modifications applied.`,
      guidance: 'Regenerate the modernization proposal to incorporate recent external edits.'
    }
  }

  // Pre-condition 5: Create and persist recovery record
  const recoveryFiles: FileChangeRecord[] = filePayloads.map((f) => ({
    filePath: f.relativeFilePath,
    originalHash: f.originalHash,
    resultingHash: f.resultingHash,
    originalContent: f.originalContent
  }))

  const recoveryRecord: RecoveryRecord = {
    changeSetId,
    projectId: changeSet.projectId,
    projectPath: projectRoot,
    target: changeSet.target,
    timestamp: Date.now(),
    files: recoveryFiles
  }

  await saveRecoveryRecord(recoveryRecord)

  // Step 6: Atomic application with rollback on write failure
  const writtenFiles: Array<{ path: string; originalContent: string }> = []

  try {
    for (const item of filePayloads) {
      await fs.promises.writeFile(item.absoluteFilePath, item.newContent, 'utf8')
      writtenFiles.push({
        path: item.absoluteFilePath,
        originalContent: item.originalContent
      })

      // Immediately verify written disk content
      const writtenDiskRaw = await fs.promises.readFile(item.absoluteFilePath, 'utf8')
      const writtenDiskHash = computeSha256(writtenDiskRaw)
      if (writtenDiskHash !== item.resultingHash) {
        throw new Error(
          `Verification failure: Written content hash (${writtenDiskHash}) does not match expected (${item.resultingHash}) for ${item.relativeFilePath}`
        )
      }
    }
  } catch (writeErr) {
    // Transaction failed - restore already written files immediately
    for (const rollbackItem of writtenFiles) {
      try {
        await fs.promises.writeFile(rollbackItem.path, rollbackItem.originalContent, 'utf8')
      } catch {
        // Log critical failure during rollback
      }
    }

    changeSet.status = 'failed'
    return {
      success: false,
      changeSetId,
      status: 'failed',
      modifiedFiles: [],
      candidateStatus: 'MODIFICATION_FAILED',
      restorationPerformed: true,
      error: `Change application failed midway: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}. Modified files were restored to original state.`,
      guidance: 'Inspect filesystem permissions and try regenerating the proposal.'
    }
  }

  // Step 7: Commit success
  changeSet.status = 'applied'

  return {
    success: true,
    changeSetId,
    status: 'applied',
    appliedAt: Date.now(),
    modifiedFiles: filePayloads.map((f) => f.relativeFilePath),
    recoveryRecordId: changeSetId,
    candidateStatus: 'READY_FOR_VERIFICATION',
    guidance:
      'Changes applied successfully to candidate project. Run Behavioral Verification to compare observable results against baseline.'
  }
}

/**
 * Restores project files to their exact pre-modernization state using the stored recovery record.
 * Refuses rollback if files were edited externally after modernization.
 */
export async function rollbackChangeSet(
  projectRoot: string,
  changeSetId: string
): Promise<RollbackResult> {
  const changeSet = activeChangeSets.get(changeSetId)
  const projectId = changeSet?.projectId || path.basename(projectRoot)

  const record = await loadRecoveryRecord(projectId, changeSetId)
  if (!record) {
    return {
      success: false,
      changeSetId,
      restoredFiles: [],
      error: `Recovery record for changeset "${changeSetId}" not found in application storage.`
    }
  }

  // Check that current files on disk match resultingHash (i.e. not modified since modernization)
  for (const fileRec of record.files) {
    const absPath = resolveSafeProjectRelativePath(projectRoot, fileRec.filePath)
    if (!fs.existsSync(absPath)) {
      return {
        success: false,
        changeSetId,
        restoredFiles: [],
        error: `Rollback refused: Target file "${fileRec.filePath}" is missing on disk.`,
        conflictDetails: {
          filePath: fileRec.filePath,
          expectedHash: fileRec.resultingHash,
          currentHash: 'MISSING'
        }
      }
    }

    const currentDiskRaw = await fs.promises.readFile(absPath, 'utf8')
    const currentHash = computeSha256(currentDiskRaw)

    if (currentHash !== fileRec.resultingHash) {
      return {
        success: false,
        changeSetId,
        restoredFiles: [],
        error: `Rollback refused: File "${fileRec.filePath}" was modified externally after modernization. Cannot safely overwrite newer changes.`,
        conflictDetails: {
          filePath: fileRec.filePath,
          expectedHash: fileRec.resultingHash,
          currentHash
        }
      }
    }
  }

  // Restore files
  const restoredFiles: string[] = []
  for (const fileRec of record.files) {
    const absPath = resolveSafeProjectRelativePath(projectRoot, fileRec.filePath)
    await fs.promises.writeFile(absPath, fileRec.originalContent, 'utf8')
    restoredFiles.push(fileRec.filePath)
  }

  if (changeSet) {
    changeSet.status = 'rolled_back'
  }

  return {
    success: true,
    changeSetId,
    restoredFiles
  }
}
