import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import * as crypto from 'crypto'
import { createRequire } from 'module'
import type {
  Baseline,
  CandidateRun,
  ComparisonResult,
  VerificationHistory,
  CandidateVerificationContext
} from '../../preload/index.d'

const req = createRequire(import.meta.url)

function getElectronApp(): { getPath(name: string): string } | null {
  try {
    const electron = req('electron')
    return electron && typeof electron.app?.getPath === 'function' ? electron.app : null
  } catch {
    return null
  }
}

let customStorageDir: string | null = null

/**
 * Sets a custom storage directory (primarily used for unit testing).
 */
export function setCustomStorageDirectory(dir: string | null): void {
  customStorageDir = dir
}

/**
 * Returns the directory used for persistent verification history storage.
 * Does not write to or alter the scanned project repository.
 */
export function getStorageDirectory(): string {
  if (customStorageDir) {
    return customStorageDir
  }

  try {
    const electronApp = getElectronApp()
    if (electronApp && typeof electronApp.getPath === 'function') {
      return path.join(electronApp.getPath('userData'), 'verification-history')
    }
  } catch {
    // Electron app may not be ready or running in headless/test mode
  }

  return path.join(os.tmpdir(), 'modernization-engine', 'verification-history')
}

/**
 * Computes a safe filesystem identifier for a project path.
 */
export function getProjectStorageFile(projectPath: string): string {
  const normalized = path.resolve(projectPath).toLowerCase()
  const hash = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16)
  const safeName = path.basename(normalized).replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(getStorageDirectory(), `${safeName}_${hash}.json`)
}

/**
 * Loads project verification history safely, recovering gracefully from missing or corrupted files.
 */
export async function loadHistory(projectPath: string): Promise<VerificationHistory> {
  const filePath = getProjectStorageFile(projectPath)

  try {
    const raw = await fs.promises.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<VerificationHistory>

    return {
      baselines: Array.isArray(parsed.baselines) ? parsed.baselines : [],
      candidateRuns: Array.isArray(parsed.candidateRuns) ? parsed.candidateRuns : [],
      latestComparisons:
        parsed.latestComparisons && typeof parsed.latestComparisons === 'object'
          ? parsed.latestComparisons
          : {},
      candidateContexts: Array.isArray(parsed.candidateContexts) ? parsed.candidateContexts : []
    }
  } catch (err: unknown) {
    const isEnoent =
      err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'ENOENT'

    if (!isEnoent && fs.existsSync(filePath)) {
      console.warn(`[VerificationStorage] Corrupted history detected at ${filePath}. Recovering...`)
      try {
        const backupPath = `${filePath}.corrupted.${Date.now()}`
        await fs.promises.rename(filePath, backupPath)
        console.warn(`[VerificationStorage] Corrupted file backed up to ${backupPath}`)
      } catch {
        // Ignore backup failure
      }
    }

    return {
      baselines: [],
      candidateRuns: [],
      latestComparisons: {},
      candidateContexts: []
    }
  }
}

/**
 * Saves a candidate verification context linked to an applied ChangeSet.
 */
export async function saveCandidateVerificationContext(
  projectPath: string,
  context: CandidateVerificationContext
): Promise<void> {
  const storageDir = getStorageDirectory()
  await fs.promises.mkdir(storageDir, { recursive: true })

  const history = await loadHistory(projectPath)
  if (!history.candidateContexts) {
    history.candidateContexts = []
  }

  history.candidateContexts.push(context)

  const filePath = getProjectStorageFile(projectPath)
  await fs.promises.writeFile(filePath, JSON.stringify(history, null, 2), 'utf8')
}

/**
 * Saves a new baseline immutably.
 * Rejects if a baseline with the same ID already exists.
 */
export async function saveBaseline(projectPath: string, baseline: Baseline): Promise<void> {
  const storageDir = getStorageDirectory()
  await fs.promises.mkdir(storageDir, { recursive: true })

  const history = await loadHistory(projectPath)

  const exists = history.baselines.some((b) => b.id === baseline.id)
  if (exists) {
    throw new Error(
      `Cannot overwrite immutable baseline: baseline with ID "${baseline.id}" already exists.`
    )
  }

  // Ensure isImmutable is explicitly true
  const immutableBaseline: Baseline = {
    ...baseline,
    isImmutable: true
  }

  history.baselines.push(immutableBaseline)

  const filePath = getProjectStorageFile(projectPath)
  await fs.promises.writeFile(filePath, JSON.stringify(history, null, 2), 'utf8')
}

/**
 * Saves a candidate run and updates the latest comparison record.
 */
export async function saveCandidateRun(
  projectPath: string,
  candidate: CandidateRun,
  comparison?: ComparisonResult
): Promise<void> {
  const storageDir = getStorageDirectory()
  await fs.promises.mkdir(storageDir, { recursive: true })

  const history = await loadHistory(projectPath)

  history.candidateRuns.push(candidate)
  if (comparison) {
    history.latestComparisons[candidate.checkId] = comparison
  }

  const filePath = getProjectStorageFile(projectPath)
  await fs.promises.writeFile(filePath, JSON.stringify(history, null, 2), 'utf8')
}

/**
 * Clears verification history for a project (useful in test teardown).
 */
export async function clearHistory(projectPath: string): Promise<void> {
  const filePath = getProjectStorageFile(projectPath)
  try {
    await fs.promises.unlink(filePath)
  } catch {
    // Ignore if file doesn't exist
  }
}
