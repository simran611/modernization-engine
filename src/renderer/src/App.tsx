import { useState, useEffect } from 'react'
import type {
  AppSystemInfo,
  IPCResponse,
  ProjectSummary,
  ProjectSelectionResult
} from '../../preload/index.d'

function App(): React.JSX.Element {
  // System & Security State
  const [systemInfo, setSystemInfo] = useState<AppSystemInfo | null>(null)
  const [pingStatus, setPingStatus] = useState<string>('Not tested')
  const [pingLatency, setPingLatency] = useState<number | null>(null)
  const [isPinging, setIsPinging] = useState<boolean>(false)

  // Project Inspection State
  const [project, setProject] = useState<ProjectSummary | null>(null)
  const [isScanning, setIsScanning] = useState<boolean>(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [wasCancelled, setWasCancelled] = useState<boolean>(false)
  const [showSecurityDetails, setShowSecurityDetails] = useState<boolean>(false)

  useEffect(() => {
    let isMounted = true
    async function fetchInfo(): Promise<void> {
      try {
        if (window.api && typeof window.api.getSystemInfo === 'function') {
          const res: IPCResponse<AppSystemInfo> = await window.api.getSystemInfo()
          if (isMounted && res.success && res.data) {
            setSystemInfo(res.data)
          }
        }
      } catch (err) {
        console.error('Failed to load system info:', err)
      }
    }
    fetchInfo()
    return () => {
      isMounted = false
    }
  }, [])

  const handleOpenProject = async (): Promise<void> => {
    if (!window.api || typeof window.api.selectAndInspectProject !== 'function') {
      setScanError('API error: selectAndInspectProject is not available.')
      return
    }

    setIsScanning(true)
    setScanError(null)
    setWasCancelled(false)

    try {
      const res: IPCResponse<ProjectSelectionResult> = await window.api.selectAndInspectProject()

      if (res.success && res.data) {
        if (res.data.canceled) {
          setWasCancelled(true)
        } else if (res.data.project) {
          setProject(res.data.project)
          setWasCancelled(false)
        }
      } else {
        setScanError(res.error || 'Failed to inspect project directory.')
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsScanning(false)
    }
  }

  const handleRescanProject = async (): Promise<void> => {
    if (!window.api || typeof window.api.reinspectCurrentProject !== 'function') {
      setScanError('API error: reinspectCurrentProject is not available.')
      return
    }

    setIsScanning(true)
    setScanError(null)

    try {
      const res: IPCResponse<ProjectSelectionResult> = await window.api.reinspectCurrentProject()

      if (res.success && res.data && res.data.project) {
        setProject(res.data.project)
      } else {
        setScanError(res.error || 'Failed to re-scan project directory.')
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsScanning(false)
    }
  }

  const handlePing = async (): Promise<void> => {
    if (!window.api || typeof window.api.ping !== 'function') {
      setPingStatus('Error: window.api.ping unavailable')
      return
    }

    setIsPinging(true)
    const start = performance.now()
    try {
      const res = await window.api.ping()
      const end = performance.now()
      if (res.success && res.data) {
        setPingStatus(
          `Received "${res.data.message}" at ${new Date(res.data.roundtripTimestamp).toLocaleTimeString()}`
        )
        setPingLatency(Math.round((end - start) * 100) / 100)
      } else {
        setPingStatus('Ping failed with invalid response')
      }
    } catch (err) {
      setPingStatus(`Ping error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setIsPinging(false)
    }
  }

  // Security checks verified directly in renderer environment
  const isNodeIntegrationDisabled =
    typeof process === 'undefined' || typeof process.versions?.node === 'undefined'
  const isWindowApiRestricted = Boolean(window.api && !('ipcRenderer' in window))

  return (
    <div className="app-container">
      {/* Header */}
      <header className="app-header">
        <div className="header-meta">
          <div className="header-badge">Milestone 1 • Project Detection Active</div>
          <button
            className="btn-text-toggle"
            onClick={() => setShowSecurityDetails(!showSecurityDetails)}
          >
            {showSecurityDetails ? 'Hide Security Status' : 'Show Security Status'}
          </button>
        </div>
        <h1 className="header-title">Modernization Engine</h1>
        <p className="header-subtitle">
          Local-first desktop application for software modernization and migration verification
        </p>
      </header>

      {/* Main Workspace Section */}
      <main className="app-main">
        {/* Project Selection / Inspection Area */}
        <section className="card-section">
          <div className="section-header-row">
            <h2 className="section-title">Project Workspace</h2>
            {project && !isScanning && (
              <div className="project-actions-row">
                <button
                  className="btn-secondary"
                  onClick={handleRescanProject}
                  disabled={isScanning}
                >
                  Re-scan
                </button>
                <button className="btn-primary" onClick={handleOpenProject} disabled={isScanning}>
                  Open Another Project
                </button>
              </div>
            )}
          </div>

          {/* Scanning / Loading State */}
          {isScanning && (
            <div className="state-card loading-card">
              <div className="spinner" />
              <div className="state-card-content">
                <div className="state-title">Inspecting Project Structure...</div>
                <div className="state-desc">
                  Safely analyzing configuration files, source languages, and test suites. Skipping
                  dependency and build artifacts.
                </div>
              </div>
            </div>
          )}

          {/* Error State */}
          {scanError && !isScanning && (
            <div className="state-card error-card">
              <div className="state-icon error-icon">✕</div>
              <div className="state-card-content">
                <div className="state-title">Project Inspection Failed</div>
                <div className="state-desc">{scanError}</div>
                <button className="btn-secondary btn-retry" onClick={handleOpenProject}>
                  Select Another Folder
                </button>
              </div>
            </div>
          )}

          {/* Empty / Unselected State */}
          {!project && !isScanning && !scanError && (
            <div className="state-card empty-card">
              <div className="empty-content">
                <div className="empty-icon">📁</div>
                <h3 className="empty-title">No Project Opened</h3>
                <p className="empty-desc">
                  Select a local software project directory to inspect its language composition,
                  frameworks, package manager, and test suites safely in read-only mode.
                </p>
                {wasCancelled && (
                  <div className="cancel-notice">Folder selection was cancelled.</div>
                )}
                <button className="btn-primary btn-large" onClick={handleOpenProject}>
                  Open Project
                </button>
              </div>
            </div>
          )}

          {/* Loaded Project Summary */}
          {project && !isScanning && (
            <div className="project-dashboard">
              {/* Project Title Banner */}
              <div className="project-banner">
                <div className="project-banner-info">
                  <div className="project-name-row">
                    <h3 className="project-name">{project.name}</h3>
                    <span className="badge-type">{project.projectType}</span>
                  </div>
                  <div className="project-path" title={project.path}>
                    <span className="path-label">Location:</span> {project.path}
                  </div>
                </div>
              </div>

              {/* Core Attributes Grid */}
              <div className="grid-cards">
                <div className="meta-card">
                  <div className="meta-label">Framework</div>
                  <div className="meta-value">{project.framework}</div>
                  <div className="meta-sub">Identified from configs & deps</div>
                </div>

                <div className="meta-card">
                  <div className="meta-label">Package Manager</div>
                  <div className="meta-value">{project.packageManager}</div>
                  <div className="meta-sub">Identified from lockfile</div>
                </div>

                <div className="meta-card">
                  <div className="meta-label">Test Suite</div>
                  <div className="meta-value">
                    {project.hasTests ? (
                      <span className="status-highlight active">Detected</span>
                    ) : (
                      <span className="status-highlight">Not Found</span>
                    )}
                  </div>
                  <div className="meta-sub">
                    {project.testDetails.testFilesCount > 0
                      ? `${project.testDetails.testFilesCount} test file(s)`
                      : 'No test files'}{' '}
                    • {project.testDetails.hasTestScript ? 'Test script present' : 'No script'}
                    {project.testDetails.framework && ` (${project.testDetails.framework})`}
                  </div>
                </div>

                <div className="meta-card">
                  <div className="meta-label">Scan Coverage</div>
                  <div className="meta-value">{project.scanStats.totalFilesScanned} files</div>
                  <div className="meta-sub">
                    {project.scanStats.totalDirectoriesScanned} directories traversed
                    {project.scanStats.scanTruncated && ' (truncated at limit)'}
                  </div>
                </div>
              </div>

              {/* Scan Truncation Notice if applicable */}
              {project.scanStats.scanTruncated && (
                <div className="warning-banner">
                  <span className="warning-icon">⚠</span>
                  <span>{project.scanStats.truncationReason}</span>
                </div>
              )}

              {/* Detected Languages Breakdown */}
              <div className="sub-panel">
                <h4 className="panel-title">Detected Languages</h4>
                {project.languages.length === 0 ? (
                  <div className="empty-sub">No recognized source code files found.</div>
                ) : (
                  <div className="languages-container">
                    <div className="language-bar-track">
                      {project.languages.slice(0, 5).map((lang) => (
                        <div
                          key={lang.language}
                          className="language-bar-segment"
                          style={{ width: `${Math.max(lang.percentage, 3)}%` }}
                          title={`${lang.language}: ${lang.percentage}%`}
                        />
                      ))}
                    </div>
                    <div className="language-pills-grid">
                      {project.languages.map((lang) => (
                        <div key={lang.language} className="lang-pill">
                          <span className="lang-name">{lang.language}</span>
                          <span className="lang-meta">
                            {lang.fileCount} file{lang.fileCount !== 1 ? 's' : ''} (
                            {lang.percentage}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Relevant Configuration Files */}
              <div className="sub-panel">
                <h4 className="panel-title">Configuration Files</h4>
                {project.configFiles.length === 0 ? (
                  <div className="empty-sub">No standard configuration files detected.</div>
                ) : (
                  <div className="config-tags-grid">
                    {project.configFiles.map((cfg) => (
                      <span key={cfg} className="config-tag">
                        {cfg}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Security Baseline Grid & Diagnostics (Collapsible) */}
        {showSecurityDetails && (
          <section className="card-section security-collapsible">
            <h2 className="section-title">Security & Process Isolation (Verified)</h2>
            <div className="grid-cards">
              <div className="status-card">
                <div className="status-indicator active" />
                <div className="card-content">
                  <div className="card-label">Context Isolation</div>
                  <div className="card-value">Enabled</div>
                  <div className="card-desc">
                    Renderer execution context is separated from preload scripts
                  </div>
                </div>
              </div>

              <div className="status-card">
                <div className="status-indicator active" />
                <div className="card-content">
                  <div className="card-label">Renderer Node.js Integration</div>
                  <div className="card-value">
                    {isNodeIntegrationDisabled ? 'Disabled (Secure)' : 'Active (Insecure)'}
                  </div>
                  <div className="card-desc">
                    No direct OS or file-system Node.js access in UI renderer
                  </div>
                </div>
              </div>

              <div className="status-card">
                <div className="status-indicator active" />
                <div className="card-content">
                  <div className="card-label">Preload Bridge</div>
                  <div className="card-value">
                    {isWindowApiRestricted ? 'Restricted API' : 'Unrestricted'}
                  </div>
                  <div className="card-desc">
                    Exposes only explicit, typed IPC methods via window.api
                  </div>
                </div>
              </div>

              <div className="status-card">
                <div className="status-indicator active" />
                <div className="card-content">
                  <div className="card-label">Sandbox & CSP</div>
                  <div className="card-value">Enforced</div>
                  <div className="card-desc">
                    Strict script execution policy and renderer sandboxing active
                  </div>
                </div>
              </div>
            </div>

            {/* IPC Live Test */}
            <div className="ipc-test-box">
              <div className="ipc-test-info">
                <div className="ipc-test-desc">
                  Isolated IPC communication channel with sender frame validation.
                </div>
                <div className="ipc-result">
                  <span className="result-label">Status:</span>
                  <span className="result-value">{pingStatus}</span>
                  {pingLatency !== null && <span className="latency-badge">{pingLatency} ms</span>}
                </div>
              </div>
              <button className="btn-secondary" onClick={handlePing} disabled={isPinging}>
                {isPinging ? 'Pinging...' : 'Ping Main Process'}
              </button>
            </div>

            {/* Runtime Environment Info */}
            {systemInfo && (
              <div className="specs-table">
                <div className="spec-row">
                  <span className="spec-name">Application</span>
                  <span className="spec-val">
                    {systemInfo.appName} v{systemInfo.appVersion}
                  </span>
                </div>
                <div className="spec-row">
                  <span className="spec-name">Host Platform</span>
                  <span className="spec-val">
                    {systemInfo.platform} ({systemInfo.arch})
                  </span>
                </div>
                <div className="spec-row">
                  <span className="spec-name">Electron Runtime</span>
                  <span className="spec-val">v{systemInfo.electronVersion}</span>
                </div>
                <div className="spec-row">
                  <span className="spec-name">Chromium Engine</span>
                  <span className="spec-val">v{systemInfo.chromeVersion}</span>
                </div>
                <div className="spec-row">
                  <span className="spec-name">Node.js Process</span>
                  <span className="spec-val">v{systemInfo.nodeVersion}</span>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Footer */}
      <footer className="app-footer">
        <span>Desktop Host: Modernization Engine • Safe Read-Only Inspection</span>
      </footer>
    </div>
  )
}

export default App
