import { contextBridge, ipcRenderer } from 'electron'
import type { ModernizationEngineAPI } from './index.d'

// Restricted preload API bridge
// Exposes only explicit, safe methods without raw IPC access
const api: ModernizationEngineAPI = Object.freeze({
  getSystemInfo: () => ipcRenderer.invoke('app:get-system-info'),
  ping: () => ipcRenderer.invoke('app:ping'),
  selectAndInspectProject: () => ipcRenderer.invoke('app:select-project'),
  reinspectCurrentProject: () => ipcRenderer.invoke('app:reinspect-current-project'),
  analyzeCompatibility: (targetNodeVersion?: string) =>
    ipcRenderer.invoke('app:analyze-compatibility', targetNodeVersion),
  getVerificationChecks: () => ipcRenderer.invoke('app:get-verification-checks'),
  getVerificationHistory: () => ipcRenderer.invoke('app:get-verification-history'),
  runVerification: (request) => ipcRenderer.invoke('app:run-verification', request),
  getSuggestedModernizationTargets: () =>
    ipcRenderer.invoke('app:get-suggested-modernization-targets'),
  analyzeModernizationImpact: (target) =>
    ipcRenderer.invoke('app:analyze-modernization-impact', target),
  generateChangeProposal: (target) => ipcRenderer.invoke('app:generate-change-proposal', target),
  applyChangeSet: (changeSetId, userApproved = true) =>
    ipcRenderer.invoke('app:apply-changeset', changeSetId, userApproved),
  rollbackChangeSet: (changeSetId) => ipcRenderer.invoke('app:rollback-changeset', changeSetId),
  getActiveChangeSet: () => ipcRenderer.invoke('app:get-active-changeset'),
  getDependencySyncState: (changeSetId) =>
    ipcRenderer.invoke('app:get-dependency-sync-state', changeSetId),
  runCandidateVerification: (request) =>
    ipcRenderer.invoke('app:run-candidate-verification', request),
  syncDependencies: (request) => ipcRenderer.invoke('app:sync-dependencies', request)
})

// Enforce context isolation
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('Failed to expose preload API via contextBridge:', error)
  }
} else {
  console.error('CRITICAL: contextIsolation must be enabled in Electron webPreferences.')
}
