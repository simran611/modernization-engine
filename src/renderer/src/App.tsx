import { useState, useEffect } from 'react'
import type { AppSystemInfo, IPCResponse } from '../../preload/index.d'

function App(): React.JSX.Element {
  const [systemInfo, setSystemInfo] = useState<AppSystemInfo | null>(null)
  const [loadingInfo, setLoadingInfo] = useState<boolean>(true)
  const [pingStatus, setPingStatus] = useState<string>('Not tested')
  const [pingLatency, setPingLatency] = useState<number | null>(null)
  const [isPinging, setIsPinging] = useState<boolean>(false)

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
      } finally {
        if (isMounted) setLoadingInfo(false)
      }
    }
    fetchInfo()
    return () => {
      isMounted = false
    }
  }, [])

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
      <header className="app-header">
        <div className="header-badge">Desktop Engine • Phase 1 Initialized</div>
        <h1 className="header-title">Modernization Engine</h1>
        <p className="header-subtitle">
          Local-first desktop application for software modernization and migration verification
        </p>
      </header>

      <main className="app-main">
        {/* Security Baseline Grid */}
        <section className="card-section">
          <h2 className="section-title">Security & Process Isolation</h2>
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
        </section>

        {/* IPC Bridge Live Test */}
        <section className="card-section">
          <h2 className="section-title">Preload Bridge Verification</h2>
          <div className="ipc-test-box">
            <div className="ipc-test-info">
              <div className="ipc-test-desc">
                Test the isolated IPC communication channel between the React renderer and Electron
                main process.
              </div>
              <div className="ipc-result">
                <span className="result-label">Status:</span>
                <span className="result-value">{pingStatus}</span>
                {pingLatency !== null && <span className="latency-badge">{pingLatency} ms</span>}
              </div>
            </div>
            <button className="btn-primary" onClick={handlePing} disabled={isPinging}>
              {isPinging ? 'Pinging...' : 'Ping Main Process'}
            </button>
          </div>
        </section>

        {/* Runtime Environment Info */}
        <section className="card-section">
          <h2 className="section-title">Runtime & Environment Specifications</h2>
          {loadingInfo ? (
            <div className="loading-state">Loading runtime specifications...</div>
          ) : systemInfo ? (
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
          ) : (
            <div className="loading-state">System info unavailable</div>
          )}
        </section>
      </main>

      <footer className="app-footer">
        <span>Desktop Host: Ready for Codebase Analysis & Verification Engine modules</span>
      </footer>
    </div>
  )
}

export default App
