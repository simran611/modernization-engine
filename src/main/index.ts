import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { inspectProject, runCompatibilityAnalysis } from './services/projectScanner'
import { detectVerificationChecks } from './services/verificationDetector'
import { executeVerificationCheck } from './services/verificationRunner'
import { compareBaselineAndCandidate } from './services/verificationComparator'
import { loadHistory, saveBaseline, saveCandidateRun } from './services/verificationStorage'
import {
  getSuggestedModernizationTargets,
  analyzeModernizationImpact
} from './services/migrationPlanner'
import { generateChangeSet } from './services/changePlanner'
import {
  applyChangeSet,
  rollbackChangeSet,
  storeChangeSet,
  clearActiveChangeSets,
  getLatestActiveChangeSet,
  getChangeSet
} from './services/changeExecutor'
import { detectDependencySyncState, executeDependencySync } from './services/dependencySyncDetector'
import { verifyCandidateChangeSet } from './services/candidateVerifier'
import {
  createModernizationRun,
  getActiveRun,
  getModernizationRun,
  listModernizationRuns,
  exportEvidenceReport,
  recordChangeSetGenerated,
  recordChangeSetApplied,
  recordCandidateVerification,
  recordRollback,
  recordDependencySyncState
} from './services/modernizationRunManager'
import { buildAIContext } from './services/aiContextBuilder'
import { executeAIAssistance, getAIAssistanceStatus } from './services/aiProvider'
import type {
  Baseline,
  CandidateRun,
  VerificationRunRequest,
  ModernizationTarget,
  CandidateVerificationRequest,
  DependencySyncRequest,
  AIRequest
} from '../preload/index.d'

// Explicitly allowed external destinations (HTTPS only)
const ALLOWED_EXTERNAL_HOSTNAMES = new Set([
  'electron-vite.org',
  'www.electron-vite.org',
  'github.com',
  'www.github.com',
  'react.dev',
  'www.react.dev',
  'electronjs.org',
  'www.electronjs.org',
  'vite.dev',
  'www.vite.dev'
])

function isAllowedExternalDestination(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl)
    // Only secure HTTPS protocol is permitted
    if (parsed.protocol !== 'https:') {
      return false
    }
    // Only explicitly allowed domains are permitted
    return ALLOWED_EXTERNAL_HOSTNAMES.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

// Validate that IPC calls originate strictly from our authorized renderer frame
function validateIpcSender(event: Electron.IpcMainInvokeEvent): void {
  const frame = event.senderFrame
  if (!frame) {
    throw new Error('IPC invocation rejected: missing sender frame')
  }

  const senderUrl = frame.url
  const devUrl = process.env['ELECTRON_RENDERER_URL']

  if (is.dev && devUrl) {
    try {
      const devOrigin = new URL(devUrl).origin
      const senderOrigin = new URL(senderUrl).origin
      if (senderOrigin === devOrigin) {
        return
      }
    } catch {
      // Invalid URL format
    }
  } else if (senderUrl.startsWith('file://')) {
    // In production, verify sender matches local renderer file
    const normalized = senderUrl.replace(/\\/g, '/').toLowerCase()
    if (
      normalized.endsWith('/renderer/index.html') ||
      normalized.endsWith('/out/renderer/index.html')
    ) {
      return
    }
  }

  throw new Error(`IPC invocation rejected: unauthorized sender origin (${senderUrl})`)
}

let mainWindow: BrowserWindow | null = null
// Stored active project path in main process memory - never trust arbitrary paths from renderer
let currentSelectedProjectRoot: string | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 740,
    minWidth: 840,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    title: 'Modernization Engine',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: is.dev,
      spellcheck: false
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Deny all permission requests (camera, mic, geolocation, notifications)
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => {
      callback(false)
    }
  )

  // Prevent attaching webviews
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  mainWindow.on('ready-to-show', () => {
    if (mainWindow) {
      mainWindow.show()
    }
  })

  // Prevent opening untrusted windows inside the renderer
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isAllowedExternalDestination(details.url)) {
      shell.openExternal(details.url)
    } else {
      console.warn(
        `[Security] Blocked window.open attempt to unauthorized destination: ${details.url}`
      )
    }
    return { action: 'deny' }
  })

  // Prevent renderer navigation away from application content
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (is.dev && devUrl && url.startsWith(devUrl)) {
      return
    }
    event.preventDefault()
    if (isAllowedExternalDestination(url)) {
      shell.openExternal(url)
    } else {
      console.warn(
        `[Security] Blocked in-app navigation attempt to unauthorized destination: ${url}`
      )
    }
  })

  // Development HMR or production local file loading
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Register restricted IPC handlers with strict sender validation
function registerIpcHandlers(): void {
  ipcMain.handle('app:ping', async (event) => {
    validateIpcSender(event)
    return {
      success: true,
      data: {
        message: 'pong',
        roundtripTimestamp: Date.now()
      },
      timestamp: Date.now()
    }
  })

  ipcMain.handle('app:get-system-info', async (event) => {
    validateIpcSender(event)
    return {
      success: true,
      data: {
        appName: 'Modernization Engine',
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electronVersion: process.versions.electron,
        chromeVersion: process.versions.chrome,
        nodeVersion: process.versions.node,
        contextIsolation: true,
        nodeIntegration: false
      },
      timestamp: Date.now()
    }
  })

  // Safe native directory selection dialog triggered solely from main process
  ipcMain.handle('app:select-project', async (event) => {
    validateIpcSender(event)
    const targetWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow

    try {
      const result = await dialog.showOpenDialog(targetWindow!, {
        title: 'Open Project Directory',
        properties: ['openDirectory', 'dontAddToRecent']
      })

      if (result.canceled || result.filePaths.length === 0) {
        return {
          success: true,
          data: {
            canceled: true
          },
          timestamp: Date.now()
        }
      }

      const selectedPath = result.filePaths[0]
      currentSelectedProjectRoot = selectedPath
      clearActiveChangeSets()

      const projectSummary = await inspectProject(selectedPath)
      return {
        success: true,
        data: {
          canceled: false,
          project: projectSummary
        },
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Project inspection error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Re-inspect the currently active project stored in main process memory
  ipcMain.handle('app:reinspect-current-project', async (event) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    try {
      const projectSummary = await inspectProject(currentSelectedProjectRoot)
      return {
        success: true,
        data: {
          canceled: false,
          project: projectSummary
        },
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Project re-inspection error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Analyze or re-analyze compatibility with a specific target Node.js version
  ipcMain.handle('app:analyze-compatibility', async (event, targetNodeVersion?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    // Input validation: ensure targetNodeVersion is a clean version string
    const sanitizedTarget =
      typeof targetNodeVersion === 'string' &&
      /^\d+(\.\d+)?(\.\d+)?$/.test(targetNodeVersion.trim().replace(/^v/, ''))
        ? targetNodeVersion.trim()
        : '20.0.0'

    try {
      const report = await runCompatibilityAnalysis(currentSelectedProjectRoot, sanitizedTarget)
      return {
        success: true,
        data: report,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Compatibility analysis error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Get available verification checks for active project
  ipcMain.handle('app:get-verification-checks', async (event) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    try {
      const checks = await detectVerificationChecks(currentSelectedProjectRoot)
      return {
        success: true,
        data: checks,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Get verification checks error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Load verification history (baselines, candidate runs, and comparisons)
  ipcMain.handle('app:get-verification-history', async (event) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    try {
      const history = await loadHistory(currentSelectedProjectRoot)
      return {
        success: true,
        data: history,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Get verification history error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Safely execute an approved verification check (baseline capture or candidate comparison)
  ipcMain.handle('app:run-verification', async (event, request?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    // Strict input validation
    if (!request || typeof request !== 'object') {
      return {
        success: false,
        error: 'Invalid request payload: expected an object.',
        timestamp: Date.now()
      }
    }

    const { checkId, mode, userApproved } = request as Partial<VerificationRunRequest>

    if (userApproved !== true) {
      return {
        success: false,
        error:
          'Execution rejected: explicit user approval is strictly required before running verification checks.',
        timestamp: Date.now()
      }
    }

    if (mode !== 'baseline' && mode !== 'candidate') {
      return {
        success: false,
        error: `Invalid mode "${mode}": expected "baseline" or "candidate".`,
        timestamp: Date.now()
      }
    }

    if (typeof checkId !== 'string' || checkId.trim().length === 0) {
      return {
        success: false,
        error: 'Invalid checkId: must be a non-empty string.',
        timestamp: Date.now()
      }
    }

    try {
      // Find matching check from available checks - NEVER accept arbitrary commands from renderer
      const availableChecks = await detectVerificationChecks(currentSelectedProjectRoot)
      const targetCheck = availableChecks.find((c) => c.id === checkId)

      if (!targetCheck) {
        return {
          success: false,
          error: `Unrecognized check ID: "${checkId}". Arbitrary command execution is prohibited.`,
          timestamp: Date.now()
        }
      }

      if (!targetCheck.isAvailable) {
        return {
          success: false,
          error: `Verification check "${targetCheck.name}" is not available: ${targetCheck.availabilityReason}`,
          timestamp: Date.now()
        }
      }

      // Execute in isolated, safe child process
      const execResult = await executeVerificationCheck(currentSelectedProjectRoot, targetCheck)

      const projectName =
        currentSelectedProjectRoot.split(/[\\/]/).filter(Boolean).pop() || 'project'
      const runId = `${mode}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

      if (mode === 'baseline') {
        const baseline: Baseline = {
          id: runId,
          projectId: projectName,
          projectName,
          projectPath: currentSelectedProjectRoot,
          timestamp: Date.now(),
          checkId: targetCheck.id,
          checkName: targetCheck.name,
          checkType: targetCheck.type,
          commandDisplay: targetCheck.commandDisplay,
          exitCode: execResult.exitCode,
          stdout: execResult.stdout,
          stderr: execResult.stderr,
          durationMs: execResult.durationMs,
          outputHash: execResult.outputHash,
          status: execResult.status,
          environment: execResult.environment,
          isImmutable: true
        }

        await saveBaseline(currentSelectedProjectRoot, baseline)

        return {
          success: true,
          data: {
            mode: 'baseline',
            record: baseline
          },
          timestamp: Date.now()
        }
      } else {
        // Candidate run: compare with latest baseline for this check
        const history = await loadHistory(currentSelectedProjectRoot)
        const baselinesForCheck = history.baselines.filter((b) => b.checkId === targetCheck.id)
        const latestBaseline = baselinesForCheck[baselinesForCheck.length - 1]

        if (!latestBaseline) {
          return {
            success: false,
            error: `Cannot run candidate verification: No baseline captured yet for "${targetCheck.name}". Capture a baseline first.`,
            timestamp: Date.now()
          }
        }

        const candidateRun: CandidateRun = {
          id: runId,
          baselineId: latestBaseline.id,
          projectId: projectName,
          projectName,
          projectPath: currentSelectedProjectRoot,
          timestamp: Date.now(),
          checkId: targetCheck.id,
          checkName: targetCheck.name,
          checkType: targetCheck.type,
          commandDisplay: targetCheck.commandDisplay,
          exitCode: execResult.exitCode,
          stdout: execResult.stdout,
          stderr: execResult.stderr,
          durationMs: execResult.durationMs,
          outputHash: execResult.outputHash,
          status: execResult.status,
          environment: execResult.environment
        }

        const comparison = compareBaselineAndCandidate(latestBaseline, candidateRun)
        await saveCandidateRun(currentSelectedProjectRoot, candidateRun, comparison)

        return {
          success: true,
          data: {
            mode: 'candidate',
            record: candidateRun,
            comparison
          },
          timestamp: Date.now()
        }
      }
    } catch (err) {
      console.error('Run verification error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Get suggested modernization targets for current project
  ipcMain.handle('app:get-suggested-modernization-targets', async (event) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    try {
      const summary = await inspectProject(currentSelectedProjectRoot)
      if (!summary.compatibilityReport) {
        return {
          success: false,
          error: 'Dependency inventory unavailable for active project',
          timestamp: Date.now()
        }
      }

      const targets = getSuggestedModernizationTargets(
        summary,
        summary.compatibilityReport.inventory
      )
      return {
        success: true,
        data: targets,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Get suggested targets error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Analyze modernization impact and generate deterministic migration plan
  ipcMain.handle('app:analyze-modernization-impact', async (event, target?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    if (!target || typeof target !== 'object') {
      return {
        success: false,
        error: 'Invalid modernization target payload.',
        timestamp: Date.now()
      }
    }

    const modTarget = target as Partial<ModernizationTarget>
    if (!modTarget.id || !modTarget.type || !modTarget.targetVersion) {
      return {
        success: false,
        error: 'Malformed target: id, type, and targetVersion are required.',
        timestamp: Date.now()
      }
    }

    // Sanitize string inputs
    const sanitizedTarget: ModernizationTarget = {
      id: String(modTarget.id).trim(),
      type: modTarget.type,
      title: String(modTarget.title || modTarget.id).trim(),
      description: String(modTarget.description || '').trim(),
      packageName: modTarget.packageName ? String(modTarget.packageName).trim() : undefined,
      currentVersion: String(modTarget.currentVersion || 'latest').trim(),
      targetVersion: String(modTarget.targetVersion).trim(),
      replacementPackage: modTarget.replacementPackage
        ? String(modTarget.replacementPackage).trim()
        : undefined
    }

    try {
      const summary = await inspectProject(currentSelectedProjectRoot)
      if (!summary.compatibilityReport) {
        return {
          success: false,
          error: 'Failed to build dependency inventory for active project.',
          timestamp: Date.now()
        }
      }

      const checks = await detectVerificationChecks(currentSelectedProjectRoot)
      const result = analyzeModernizationImpact(
        summary.compatibilityReport.inventory,
        summary,
        sanitizedTarget,
        checks
      )

      return {
        success: true,
        data: result,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Modernization impact analysis error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 5: Generate deterministic ChangeSet proposal
  ipcMain.handle('app:generate-change-proposal', async (event, target?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    if (!target || typeof target !== 'object') {
      return {
        success: false,
        error: 'Invalid modernization target payload.',
        timestamp: Date.now()
      }
    }

    const modTarget = target as Partial<ModernizationTarget>
    if (!modTarget.id || !modTarget.type || !modTarget.targetVersion) {
      return {
        success: false,
        error: 'Malformed target: id, type, and targetVersion are required.',
        timestamp: Date.now()
      }
    }

    const sanitizedTarget: ModernizationTarget = {
      id: String(modTarget.id).trim(),
      type: modTarget.type,
      title: String(modTarget.title || modTarget.id).trim(),
      description: String(modTarget.description || '').trim(),
      packageName: modTarget.packageName ? String(modTarget.packageName).trim() : undefined,
      currentVersion: String(modTarget.currentVersion || 'latest').trim(),
      targetVersion: String(modTarget.targetVersion).trim(),
      replacementPackage: modTarget.replacementPackage
        ? String(modTarget.replacementPackage).trim()
        : undefined
    }

    try {
      const summary = await inspectProject(currentSelectedProjectRoot)
      const checks = await detectVerificationChecks(currentSelectedProjectRoot)
      const changeSet = await generateChangeSet(
        currentSelectedProjectRoot,
        summary,
        sanitizedTarget,
        checks
      )

      storeChangeSet(changeSet)

      // Milestone 7: Link ChangeSet to active or new ModernizationRun
      let activeRun = getActiveRun(currentSelectedProjectRoot)
      if (!activeRun || activeRun.target.id !== sanitizedTarget.id) {
        activeRun = await createModernizationRun(currentSelectedProjectRoot, sanitizedTarget)
      }
      await recordChangeSetGenerated(currentSelectedProjectRoot, activeRun.runId, changeSet)

      return {
        success: true,
        data: changeSet,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Generate change proposal error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 5: Apply approved ChangeSet with stale-file checks & recovery records
  ipcMain.handle(
    'app:apply-changeset',
    async (event, changeSetIdOrPayload?: unknown, maybeApproved?: unknown) => {
      validateIpcSender(event)
      if (!currentSelectedProjectRoot) {
        return {
          success: false,
          error: 'No project is currently selected',
          timestamp: Date.now()
        }
      }

      let changeSetId: string = ''
      let userApproved: boolean = false

      if (typeof changeSetIdOrPayload === 'object' && changeSetIdOrPayload !== null) {
        const payload = changeSetIdOrPayload as { changeSetId?: unknown; userApproved?: unknown }
        changeSetId = typeof payload.changeSetId === 'string' ? payload.changeSetId.trim() : ''
        userApproved = payload.userApproved === true
      } else if (typeof changeSetIdOrPayload === 'string') {
        changeSetId = changeSetIdOrPayload.trim()
        userApproved = maybeApproved === true
      }

      if (!changeSetId) {
        return {
          success: false,
          error: 'Invalid changeSetId provided',
          timestamp: Date.now()
        }
      }

      if (userApproved !== true) {
        return {
          success: false,
          error:
            'Execution rejected: explicit user approval is strictly required before applying changes.',
          timestamp: Date.now()
        }
      }

      try {
        const result = await applyChangeSet(currentSelectedProjectRoot, changeSetId, userApproved)
        if (result.success) {
          const activeRun = getActiveRun(currentSelectedProjectRoot)
          if (activeRun) {
            await recordChangeSetApplied(currentSelectedProjectRoot, activeRun.runId, result)
          }
        }
        return {
          success: result.success,
          data: result,
          error: result.error,
          timestamp: Date.now()
        }
      } catch (err) {
        console.error('Apply changeset error:', err)
        return {
          success: false,
          error: err instanceof Error ? err.message : String(err),
          timestamp: Date.now()
        }
      }
    }
  )

  // Milestone 5: Rollback applied ChangeSet using recovery records
  ipcMain.handle('app:rollback-changeset', async (event, changeSetId?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    if (!changeSetId || typeof changeSetId !== 'string') {
      return {
        success: false,
        error: 'Invalid changeSetId provided',
        timestamp: Date.now()
      }
    }

    try {
      const result = await rollbackChangeSet(currentSelectedProjectRoot, changeSetId.trim())
      const activeRun = getActiveRun(currentSelectedProjectRoot)
      if (activeRun) {
        await recordRollback(currentSelectedProjectRoot, activeRun.runId, result)
      }
      return {
        success: result.success,
        data: result,
        error: result.error,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Rollback changeset error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 5: Get latest active ChangeSet
  ipcMain.handle('app:get-active-changeset', async (event) => {
    validateIpcSender(event)
    return {
      success: true,
      data: getLatestActiveChangeSet(),
      timestamp: Date.now()
    }
  })

  // Milestone 6: Get dependency synchronization state for an applied or active target
  ipcMain.handle('app:get-dependency-sync-state', async (event, changeSetId?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    try {
      const activeCS =
        typeof changeSetId === 'string' && changeSetId.trim()
          ? getChangeSet(changeSetId.trim()) || getLatestActiveChangeSet()
          : getLatestActiveChangeSet()

      if (!activeCS) {
        return {
          success: false,
          error: 'No active modernization ChangeSet found to inspect dependency state.',
          timestamp: Date.now()
        }
      }

      const summary = await inspectProject(currentSelectedProjectRoot)
      const syncState = await detectDependencySyncState(
        currentSelectedProjectRoot,
        activeCS.target,
        summary.packageManager
      )

      const activeRun = getActiveRun(currentSelectedProjectRoot)
      if (activeRun) {
        await recordDependencySyncState(currentSelectedProjectRoot, activeRun.runId, syncState)
      }

      return {
        success: true,
        data: syncState,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Get dependency sync state error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 6: Candidate Verification linked to applied ChangeSet
  ipcMain.handle('app:run-candidate-verification', async (event, request?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    const req = request as Partial<CandidateVerificationRequest>
    if (!req || typeof req !== 'object' || !req.changeSetId) {
      return {
        success: false,
        error: 'Invalid request: changeSetId is required for candidate verification.',
        timestamp: Date.now()
      }
    }

    if (req.userApproved !== true) {
      return {
        success: false,
        error:
          'Execution rejected: explicit user approval is strictly required before candidate verification can proceed.',
        timestamp: Date.now()
      }
    }

    try {
      const summary = await inspectProject(currentSelectedProjectRoot)
      const context = await verifyCandidateChangeSet(
        currentSelectedProjectRoot,
        req.changeSetId.trim(),
        true,
        Array.isArray(req.checkIds) ? req.checkIds : undefined,
        { packageManager: summary.packageManager }
      )

      const activeRun = getActiveRun(currentSelectedProjectRoot)
      if (activeRun) {
        await recordCandidateVerification(currentSelectedProjectRoot, activeRun.runId, context)
      }

      return {
        success: true,
        data: context,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Candidate verification error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 6: Safely synchronize dependencies with explicit approval
  ipcMain.handle('app:sync-dependencies', async (event, request?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    const req = request as Partial<DependencySyncRequest>
    if (!req || req.userApproved !== true) {
      return {
        success: false,
        error:
          'Execution rejected: explicit user approval is strictly required before running package manager synchronization.',
        timestamp: Date.now()
      }
    }

    try {
      const summary = await inspectProject(currentSelectedProjectRoot)
      const result = await executeDependencySync(
        currentSelectedProjectRoot,
        summary.packageManager,
        true
      )

      const activeCS = getLatestActiveChangeSet()
      let syncState
      if (activeCS) {
        syncState = await detectDependencySyncState(
          currentSelectedProjectRoot,
          activeCS.target,
          summary.packageManager
        )
      }

      return {
        success: result.success,
        data: {
          ...result,
          syncState
        },
        error: result.error,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Dependency sync error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 7: Create Modernization Run
  ipcMain.handle('app:create-modernization-run', async (event, target?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    if (!target || typeof target !== 'object') {
      return {
        success: false,
        error: 'Invalid modernization target payload.',
        timestamp: Date.now()
      }
    }

    const modTarget = target as Partial<ModernizationTarget>
    if (!modTarget.id || !modTarget.type || !modTarget.targetVersion) {
      return {
        success: false,
        error: 'Malformed target: id, type, and targetVersion are required.',
        timestamp: Date.now()
      }
    }

    const sanitizedTarget: ModernizationTarget = {
      id: String(modTarget.id).trim(),
      type: modTarget.type,
      title: String(modTarget.title || modTarget.id).trim(),
      description: String(modTarget.description || '').trim(),
      packageName: modTarget.packageName ? String(modTarget.packageName).trim() : undefined,
      currentVersion: String(modTarget.currentVersion || 'latest').trim(),
      targetVersion: String(modTarget.targetVersion).trim(),
      replacementPackage: modTarget.replacementPackage
        ? String(modTarget.replacementPackage).trim()
        : undefined
    }

    try {
      const run = await createModernizationRun(currentSelectedProjectRoot, sanitizedTarget)
      return {
        success: true,
        data: run,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Create modernization run error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 7: Get active Modernization Run
  ipcMain.handle('app:get-active-modernization-run', async (event) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    return {
      success: true,
      data: getActiveRun(currentSelectedProjectRoot),
      timestamp: Date.now()
    }
  })

  // Milestone 7: Get Modernization Run by runId (Read-Only)
  ipcMain.handle('app:get-modernization-run', async (event, runId?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    if (typeof runId !== 'string' || !runId.trim()) {
      return {
        success: false,
        error: 'Invalid runId provided: must be a non-empty string.',
        timestamp: Date.now()
      }
    }

    try {
      const run = await getModernizationRun(currentSelectedProjectRoot, runId.trim())
      return {
        success: true,
        data: run,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Get modernization run error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 7: List all Modernization Runs for active project
  ipcMain.handle('app:list-modernization-runs', async (event) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    try {
      const runs = await listModernizationRuns(currentSelectedProjectRoot)
      return {
        success: true,
        data: runs,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('List modernization runs error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 7: Export complete Modernization Evidence Report (Read-Only)
  ipcMain.handle('app:export-evidence-report', async (event, runId?: unknown, format?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    if (typeof runId !== 'string' || !runId.trim()) {
      return {
        success: false,
        error: 'Invalid runId provided: must be a non-empty string.',
        timestamp: Date.now()
      }
    }

    const exportFormat = format === 'json' ? 'json' : 'markdown'

    try {
      const report = await exportEvidenceReport(
        currentSelectedProjectRoot,
        runId.trim(),
        exportFormat
      )
      return {
        success: true,
        data: report,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Export evidence report error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })

  // Milestone 8: AI Assistance Status
  ipcMain.handle('app:get-ai-assistance-status', async (event) => {
    validateIpcSender(event)
    return {
      success: true,
      data: getAIAssistanceStatus(),
      timestamp: Date.now()
    }
  })

  // Milestone 8: Request Evidence-Grounded AI Assistance
  ipcMain.handle('app:request-ai-assistance', async (event, requestPayload?: unknown) => {
    validateIpcSender(event)
    if (!currentSelectedProjectRoot) {
      return {
        success: false,
        error: 'No project is currently selected',
        timestamp: Date.now()
      }
    }

    if (!requestPayload || typeof requestPayload !== 'object') {
      return {
        success: false,
        error: 'Invalid AI assistance request payload.',
        timestamp: Date.now()
      }
    }

    const req = requestPayload as Partial<AIRequest>
    const contextType = req.contextType || 'target_impact'

    try {
      const summary = await inspectProject(currentSelectedProjectRoot)
      const checks = await detectVerificationChecks(currentSelectedProjectRoot)
      const inventory = summary.compatibilityReport?.inventory

      let target: ModernizationTarget | undefined
      let allTargets: ModernizationTarget[] = []
      let impactAnalysis: import('../preload/index.d').ImpactAnalysisSummary | undefined
      const findings = summary.compatibilityReport?.findings || []

      if (inventory) {
        allTargets = getSuggestedModernizationTargets(summary, inventory)
      }

      if (req.targetId) {
        target = allTargets.find((t) => t.id === req.targetId)
      } else if (allTargets.length > 0) {
        target = allTargets[0]
      }

      if (target && inventory) {
        try {
          const impactRes = analyzeModernizationImpact(inventory, summary, target, checks)
          impactAnalysis = impactRes.impact
        } catch {
          // Impact analysis failure handled gracefully
        }
      }

      // Check for active or specified run
      let run: import('../preload/index.d').ModernizationRun | null = null
      if (req.runId) {
        run = await getModernizationRun(currentSelectedProjectRoot, req.runId)
      } else {
        run = getActiveRun(currentSelectedProjectRoot)
      }

      // Check dependency sync state if changeset exists
      let dependencySyncState = run?.dependencySyncState
      const activeCS = getLatestActiveChangeSet()
      if (!dependencySyncState && activeCS) {
        try {
          dependencySyncState = await detectDependencySyncState(
            currentSelectedProjectRoot,
            activeCS.target,
            summary.packageManager
          )
        } catch {
          // Ignore sync check error
        }
      }

      // Build safe AI Context
      const aiContext = buildAIContext({
        contextType,
        projectPath: currentSelectedProjectRoot,
        projectSummary: summary,
        targetNodeVersion: summary.compatibilityReport?.targetNodeVersion,
        target,
        allTargets,
        findingId: req.findingId,
        findings,
        impactAnalysis,
        dependencySyncState,
        candidateVerification: run?.candidateVerification,
        modernizationRun: run || undefined,
        userQuestion: req.userQuestion
      })

      // Execute AI reasoning with bounded timeout and validation
      const recommendation = await executeAIAssistance(aiContext)

      return {
        success: true,
        data: recommendation,
        timestamp: Date.now()
      }
    } catch (err) {
      console.error('Request AI assistance error:', err)
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now()
      }
    }
  })
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.modernizationengine.app')

  // Watch window shortcuts only in development mode
  if (is.dev) {
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })
  }

  registerIpcHandlers()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
