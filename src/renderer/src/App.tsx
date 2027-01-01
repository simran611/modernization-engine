import { useState, useEffect } from 'react'
import type {
  AppSystemInfo,
  IPCResponse,
  ProjectSummary,
  ProjectSelectionResult,
  CompatibilityReport,
  FindingSeverity,
  VerificationCheck,
  VerificationHistory,
  Baseline,
  CandidateRun,
  VerificationRunResult,
  ModernizationTarget,
  ModernizationTargetType,
  ModernizationAnalysisResult,
  ChangeSet,
  ChangeExecutionResult,
  RollbackResult,
  CandidateVerificationContext,
  DependencySyncState,
  ModernizationRun,
  ModernizationRunSummary,
  EvidenceReportExport,
  AIRecommendation,
  AIRequest,
  AIAssistanceStatus
} from '../../preload/index.d'

const TARGET_NODE_OPTIONS = [
  { label: 'Node.js 24 (Latest)', value: '24.0.0' },
  { label: 'Node.js 22 (LTS)', value: '22.0.0' },
  { label: 'Node.js 20 (LTS)', value: '20.0.0' },
  { label: 'Node.js 18 (Maintenance)', value: '18.0.0' },
  { label: 'Node.js 16 (Legacy)', value: '16.0.0' }
]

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

  // Milestone 2 Compatibility & Inventory State
  const [targetNodeVersion, setTargetNodeVersion] = useState<string>('20.0.0')
  const [isAnalyzingTarget, setIsAnalyzingTarget] = useState<boolean>(false)
  const [activeTab, setActiveTab] = useState<
    'findings' | 'declared' | 'graph' | 'verification' | 'planning' | 'audit'
  >('findings')
  const [severityFilter, setSeverityFilter] = useState<'all' | FindingSeverity>('all')

  // Milestone 3 Verification State
  const [verificationChecks, setVerificationChecks] = useState<VerificationCheck[]>([])
  const [verificationHistory, setVerificationHistory] = useState<VerificationHistory | null>(null)
  const [selectedCheckId, setSelectedCheckId] = useState<string>('check:typecheck')
  const [showApprovalModal, setShowApprovalModal] = useState<boolean>(false)
  const [approvalAcknowledged, setApprovalAcknowledged] = useState<boolean>(false)
  const [isRunningVerification, setIsRunningVerification] = useState<boolean>(false)
  const [verificationError, setVerificationError] = useState<string | null>(null)
  const [viewingOutputRecord, setViewingOutputRecord] = useState<Baseline | CandidateRun | null>(
    null
  )
  const [outputTab, setOutputTab] = useState<'stdout' | 'stderr'>('stdout')

  // Milestone 4 Modernization Planning State
  const [suggestedTargets, setSuggestedTargets] = useState<ModernizationTarget[]>([])
  const [selectedTarget, setSelectedTarget] = useState<ModernizationTarget | null>(null)
  const [customTargetPackage, setCustomTargetPackage] = useState<string>('')
  const [customCurrentVersion, setCustomCurrentVersion] = useState<string>('')
  const [customTargetVersion, setCustomTargetVersion] = useState<string>('')
  const [customTargetType, setCustomTargetType] =
    useState<ModernizationTargetType>('dependency_upgrade')
  const [isAnalyzingImpact, setIsAnalyzingImpact] = useState<boolean>(false)
  const [impactResult, setImpactResult] = useState<ModernizationAnalysisResult | null>(null)
  const [impactFilter, setImpactFilter] = useState<
    'all' | 'direct' | 'indirect' | 'manifest' | 'config'
  >('all')
  const [expandedImpactId, setExpandedImpactId] = useState<string | null>(null)

  // Milestone 5 Controlled Modernization State
  const [changeSet, setChangeSet] = useState<ChangeSet | null>(null)
  const [isGeneratingProposal, setIsGeneratingProposal] = useState<boolean>(false)
  const [proposalError, setProposalError] = useState<string | null>(null)
  const [isApplyingChanges, setIsApplyingChanges] = useState<boolean>(false)
  const [applyResult, setApplyResult] = useState<ChangeExecutionResult | null>(null)
  const [isRollingBack, setIsRollingBack] = useState<boolean>(false)
  const [rollbackResult, setRollbackResult] = useState<RollbackResult | null>(null)
  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null)

  // Milestone 6 Candidate Verification & Evidence State
  const [candidateContext, setCandidateContext] = useState<CandidateVerificationContext | null>(
    null
  )
  const [dependencySyncState, setDependencySyncState] = useState<DependencySyncState | null>(null)
  const [isLoadingSyncState, setIsLoadingSyncState] = useState<boolean>(false)
  const [isVerifyingCandidate, setIsVerifyingCandidate] = useState<boolean>(false)
  const [candidateVerifyError, setCandidateVerifyError] = useState<string | null>(null)
  const [isSyncingDeps, setIsSyncingDeps] = useState<boolean>(false)
  const [syncDepsOutput, setSyncDepsOutput] = useState<string | null>(null)
  const [showSyncOutput, setShowSyncOutput] = useState<boolean>(false)

  // Milestone 7 Modernization Audit & Evidence State
  const [historicalRuns, setHistoricalRuns] = useState<ModernizationRunSummary[]>([])
  const [selectedRun, setSelectedRun] = useState<ModernizationRun | null>(null)
  const [isLoadingHistoricalRun, setIsLoadingHistoricalRun] = useState<boolean>(false)
  const [showReportModal, setShowReportModal] = useState<boolean>(false)
  const [reportExport, setReportExport] = useState<EvidenceReportExport | null>(null)
  const [reportFormat, setReportFormat] = useState<'markdown' | 'json'>('markdown')
  const [isExportingReport, setIsExportingReport] = useState<boolean>(false)
  const [reportCopied, setReportCopied] = useState<boolean>(false)

  // Milestone 8 Evidence-Grounded AI Assistance State
  const [aiRecommendation, setAiRecommendation] = useState<AIRecommendation | null>(null)
  const [isLoadingAI, setIsLoadingAI] = useState<boolean>(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [activeAIContextType, setActiveAIContextType] = useState<string | null>(null)
  const [activeAITargetId, setActiveAITargetId] = useState<string | null>(null)
  const [activeAIFindingId, setActiveAIFindingId] = useState<string | null>(null)
  const [activeAIRunId, setActiveAIRunId] = useState<string | null>(null)
  const [aiStatus, setAiStatus] = useState<AIAssistanceStatus | null>(null)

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
        if (window.api && typeof window.api.getAIAssistanceStatus === 'function') {
          const aiRes = await window.api.getAIAssistanceStatus()
          if (isMounted && aiRes.success && aiRes.data) {
            setAiStatus(aiRes.data)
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

  const loadVerificationData = async (): Promise<void> => {
    if (!window.api?.getVerificationChecks || !window.api?.getVerificationHistory) return
    try {
      const [checksRes, historyRes] = await Promise.all([
        window.api.getVerificationChecks(),
        window.api.getVerificationHistory()
      ])
      if (checksRes.success && checksRes.data) {
        setVerificationChecks(checksRes.data)
        if (checksRes.data.length > 0 && !checksRes.data.some((c) => c.id === selectedCheckId)) {
          const firstAvail = checksRes.data.find((c) => c.isAvailable)
          setSelectedCheckId(firstAvail ? firstAvail.id : checksRes.data[0].id)
        }
      }
      if (historyRes.success && historyRes.data) {
        setVerificationHistory(historyRes.data)
      }
    } catch (err) {
      console.error('Failed to load verification info:', err)
    }
  }

  const loadModernizationTargets = async (): Promise<void> => {
    if (!window.api?.getSuggestedModernizationTargets) return
    try {
      const res = await window.api.getSuggestedModernizationTargets()
      if (res.success && res.data) {
        setSuggestedTargets(res.data)
        if (res.data.length > 0 && !selectedTarget) {
          setSelectedTarget(res.data[0])
        }
      }
    } catch (err) {
      console.error('Failed to load suggested modernization targets:', err)
    }
  }

  const loadHistoricalRuns = async (): Promise<void> => {
    if (!window.api || typeof window.api.listModernizationRuns !== 'function') return
    setIsLoadingHistoricalRun(true)
    try {
      const res = await window.api.listModernizationRuns()
      if (res.success && res.data) {
        setHistoricalRuns(res.data)
        if (res.data.length > 0 && !selectedRun) {
          await handleSelectHistoricalRun(res.data[0].runId)
        }
      }
    } catch (err) {
      console.error('Failed to load historical runs:', err)
    } finally {
      setIsLoadingHistoricalRun(false)
    }
  }

  const handleSelectHistoricalRun = async (runId: string): Promise<void> => {
    if (!window.api || typeof window.api.getModernizationRun !== 'function') return
    setIsLoadingHistoricalRun(true)
    try {
      const res = await window.api.getModernizationRun(runId)
      if (res.success && res.data) {
        setSelectedRun(res.data)
      }
    } catch (err) {
      console.error('Failed to load modernization run:', err)
    } finally {
      setIsLoadingHistoricalRun(false)
    }
  }

  const handleOpenReportModal = async (
    runId: string,
    format: 'markdown' | 'json' = 'markdown'
  ): Promise<void> => {
    if (!window.api || typeof window.api.exportEvidenceReport !== 'function') return
    setIsExportingReport(true)
    setReportFormat(format)
    setReportCopied(false)
    try {
      const res = await window.api.exportEvidenceReport(runId, format)
      if (res.success && res.data) {
        setReportExport(res.data)
        setShowReportModal(true)
      }
    } catch (err) {
      console.error('Failed to export evidence report:', err)
    } finally {
      setIsExportingReport(false)
    }
  }

  const handleCopyReport = async (): Promise<void> => {
    if (!reportExport) return
    try {
      await navigator.clipboard.writeText(reportExport.content)
      setReportCopied(true)
      setTimeout(() => setReportCopied(false), 2500)
    } catch (err) {
      console.error('Failed to copy report:', err)
    }
  }

  const handleRequestAIAssistance = async (req: AIRequest): Promise<void> => {
    if (!window.api || typeof window.api.requestAIAssistance !== 'function') {
      setAiError('AI assistance API is not available.')
      return
    }
    setIsLoadingAI(true)
    setAiError(null)
    setActiveAIContextType(req.contextType)
    setActiveAITargetId(req.targetId || null)
    setActiveAIFindingId(req.findingId || null)
    setActiveAIRunId(req.runId || null)
    try {
      const res = await window.api.requestAIAssistance(req)
      if (res.success && res.data) {
        setAiRecommendation(res.data)
      } else {
        setAiError(res.error || 'Failed to retrieve AI assistance.')
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      setAiError(msg || 'Error occurred while contacting AI assistance.')
    } finally {
      setIsLoadingAI(false)
    }
  }

  const renderAIPanel = (
    expectedContextType?: string,
    expectedTargetId?: string,
    expectedFindingId?: string,
    expectedRunId?: string
  ): React.JSX.Element | null => {
    if (isLoadingAI) {
      return (
        <div className="ai-assistance-panel">
          <div className="ai-loading-box">
            <span className="spinner-small" /> Analyzing engine evidence with AI reasoning
            assistant...
          </div>
        </div>
      )
    }

    if (aiError) {
      return (
        <div className="ai-assistance-panel">
          <div className="ai-error-banner">
            <strong>AI Assistance Error:</strong> {aiError}
          </div>
        </div>
      )
    }

    if (!aiRecommendation) return null

    if (expectedContextType && activeAIContextType !== expectedContextType) return null
    if (expectedTargetId && activeAITargetId !== expectedTargetId) return null
    if (expectedFindingId && activeAIFindingId !== expectedFindingId) return null
    if (expectedRunId && activeAIRunId !== expectedRunId) return null

    const rec = aiRecommendation

    return (
      <div className="ai-assistance-panel">
        <div className="ai-header-bar">
          <div className="ai-title-group">
            <span className="ai-badge-advisory">AI ADVISORY ASSISTANT</span>
            <span className="engine-evidence-tag">GROUNDED IN ENGINE EVIDENCE</span>
            <span className="ai-provider-info">
              {rec.provider} • {rec.model}
            </span>
          </div>
          <div className="ai-badges-right">
            <span className={`ai-confidence-badge conf-${rec.confidence}`}>
              CONFIDENCE: {rec.confidence.toUpperCase()}
            </span>
            <span className="ai-risk-badge">TYPE: {rec.type.toUpperCase()}</span>
            <button
              className="btn-text-action"
              style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}
              onClick={() => {
                setAiRecommendation(null)
                setActiveAIContextType(null)
                setActiveAITargetId(null)
                setActiveAIFindingId(null)
                setActiveAIRunId(null)
              }}
            >
              ✕ Dismiss
            </button>
          </div>
        </div>

        <div className="ai-notice-banner">
          ⚠️ <strong>Advisory Explanation Only:</strong> This AI explanation interprets facts
          already established by the deterministic modernization engine. The AI does not modify
          files, execute commands, or decide safety outcomes.
        </div>

        <div className="ai-body-content">
          <h4 className="ai-rec-title">{rec.title}</h4>
          <p className="ai-rec-summary">{rec.summary}</p>

          {rec.recommendation && (
            <div className="ai-recommendation-box" style={{ marginTop: '0.75rem' }}>
              <div className="ai-section-label">Advisory Recommendation:</div>
              <p style={{ margin: '0.25rem 0', fontSize: '0.9rem' }}>{rec.recommendation}</p>
            </div>
          )}

          {rec.claims && rec.claims.length > 0 && (
            <div className="ai-claims-section">
              <div className="ai-section-label">Evidence-Grounded Claims & Citations:</div>
              <div className="ai-claims-grid">
                {rec.claims.map((claim, idx) => (
                  <div
                    key={idx}
                    className={`ai-claim-card ${claim.supported ? 'claim-supported' : 'claim-unsupported'}`}
                  >
                    <div className="claim-statement">{claim.text}</div>
                    <div className="claim-citations">
                      <span className="cite-label">Cited Engine Evidence:</span>
                      {claim.evidenceIds.map((eid) => (
                        <span
                          key={eid}
                          className="ai-evidence-pill"
                          title={`Engine Evidence ID: ${eid}`}
                        >
                          🏷️ {eid}
                        </span>
                      ))}
                      {!claim.supported && (
                        <span className="claim-warning-tag">⚠️ Unverified Citation</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {rec.limitations && rec.limitations.length > 0 && (
            <div className="ai-caveats-box">
              <div className="ai-caveats-title">Boundaries & Limitations:</div>
              <ul className="ai-caveats-list">
                {rec.limitations.map((lim, idx) => (
                  <li key={idx}>• {lim}</li>
                ))}
              </ul>
            </div>
          )}

          {rec.validation && (
            <div
              className="ai-validation-box"
              style={{
                fontSize: '0.8rem',
                color: 'var(--text-muted)',
                marginTop: '0.75rem',
                borderTop: '1px solid rgba(255,255,255,0.08)',
                paddingTop: '0.5rem'
              }}
            >
              🛡️ <strong>Validation:</strong>{' '}
              {rec.validation.valid
                ? 'All claims verified against deterministic engine evidence'
                : 'Contains unverified claims or missing evidence citations'}
              {rec.validation.unsupportedClaimsCount > 0 &&
                ` (${rec.validation.unsupportedClaimsCount} unsupported claim(s) flagged)`}
            </div>
          )}
        </div>
      </div>
    )
  }

  const handleRunImpactAnalysis = async (targetToRun?: ModernizationTarget): Promise<void> => {
    const target = targetToRun || selectedTarget
    if (!target || !window.api?.analyzeModernizationImpact) return

    setIsAnalyzingImpact(true)
    try {
      const res = await window.api.analyzeModernizationImpact(target)
      if (res.success && res.data) {
        setImpactResult(res.data)
        setSelectedTarget(target)
      }
    } catch (err) {
      console.error('Failed to analyze modernization impact:', err)
    } finally {
      setIsAnalyzingImpact(false)
    }
  }

  const handleGenerateChangeProposal = async (targetToRun?: ModernizationTarget): Promise<void> => {
    const target = targetToRun || selectedTarget
    if (!target || !window.api?.generateChangeProposal) return

    setIsGeneratingProposal(true)
    setProposalError(null)
    setApplyResult(null)
    setRollbackResult(null)
    try {
      const res = await window.api.generateChangeProposal(target)
      if (res.success && res.data) {
        setChangeSet(res.data)
        if (res.data.changes.length > 0) {
          setExpandedDiffId(res.data.changes[0].id)
        }
      } else {
        setProposalError(res.error || 'Failed to generate change proposal')
      }
    } catch (err) {
      console.error('Failed to generate change proposal:', err)
      setProposalError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsGeneratingProposal(false)
    }
  }

  const handleApplyChangeSet = async (): Promise<void> => {
    if (!changeSet || !window.api?.applyChangeSet) return

    setIsApplyingChanges(true)
    setProposalError(null)
    try {
      const res = await window.api.applyChangeSet(changeSet.id, true)
      if (res.success && res.data) {
        setApplyResult(res.data)
        setChangeSet((prev) => (prev ? { ...prev, status: 'applied' } : null))
        await loadVerificationData()
        loadDependencySyncState(changeSet.id)
      } else {
        setProposalError(res.error || 'Failed to apply change set')
        if (res.data?.staleConflicts && res.data.staleConflicts.length > 0) {
          setApplyResult(res.data)
        }
      }
    } catch (err) {
      console.error('Failed to apply change set:', err)
      setProposalError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsApplyingChanges(false)
    }
  }

  const handleRollbackChangeSet = async (): Promise<void> => {
    if (!changeSet || !window.api?.rollbackChangeSet) return

    setIsRollingBack(true)
    setProposalError(null)
    try {
      const res = await window.api.rollbackChangeSet(changeSet.id)
      if (res.success && res.data) {
        setRollbackResult(res.data)
        setChangeSet((prev) => (prev ? { ...prev, status: 'rolled_back' } : null))
        await loadVerificationData()
      } else {
        setProposalError(res.error || 'Failed to rollback change set')
      }
    } catch (err) {
      console.error('Failed to rollback change set:', err)
      setProposalError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsRollingBack(false)
    }
  }

  const loadDependencySyncState = async (csId?: string): Promise<void> => {
    if (!window.api?.getDependencySyncState) return
    setIsLoadingSyncState(true)
    try {
      const res = await window.api.getDependencySyncState(csId)
      if (res.success && res.data) {
        setDependencySyncState(res.data)
      }
    } catch (err) {
      console.error('Failed to load dependency sync state:', err)
    } finally {
      setIsLoadingSyncState(false)
    }
  }

  const handleRunCandidateVerification = async (): Promise<void> => {
    const cs = changeSet || (await window.api?.getActiveChangeSet())?.data
    if (!cs || !window.api?.runCandidateVerification) return

    setIsVerifyingCandidate(true)
    setCandidateVerifyError(null)
    try {
      const res = await window.api.runCandidateVerification({
        changeSetId: cs.id,
        userApproved: true
      })
      if (res.success && res.data) {
        setCandidateContext(res.data)
        setDependencySyncState(res.data.dependencySyncState)
        await loadVerificationData()
      } else {
        setCandidateVerifyError(res.error || 'Failed to complete candidate verification')
      }
    } catch (err) {
      console.error('Failed to run candidate verification:', err)
      setCandidateVerifyError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsVerifyingCandidate(false)
    }
  }

  const handleSyncDependencies = async (): Promise<void> => {
    if (!window.api?.syncDependencies) return

    setIsSyncingDeps(true)
    try {
      const res = await window.api.syncDependencies({ userApproved: true })
      if (res.data) {
        setSyncDepsOutput(
          res.data.output || (res.data.error ? `Error: ${res.data.error}` : 'Install completed.')
        )
        if (res.data.syncState) {
          setDependencySyncState(res.data.syncState)
        }
      }
      await loadDependencySyncState(changeSet?.id)
      setShowSyncOutput(true)
    } catch (err) {
      console.error('Failed to sync dependencies:', err)
      setSyncDepsOutput(err instanceof Error ? err.message : String(err))
      setShowSyncOutput(true)
    } finally {
      setIsSyncingDeps(false)
    }
  }

  const handleRejectProposal = (): void => {
    if (changeSet) {
      setChangeSet({ ...changeSet, status: 'rejected' })
    }
  }

  const handleExecuteVerification = async (mode: 'baseline' | 'candidate'): Promise<void> => {
    if (!approvalAcknowledged) {
      setVerificationError('You must explicitly approve child process execution before running.')
      return
    }
    if (!window.api?.runVerification) {
      setVerificationError('runVerification API is unavailable.')
      return
    }

    setIsRunningVerification(true)
    setVerificationError(null)

    try {
      const res: IPCResponse<VerificationRunResult> = await window.api.runVerification({
        checkId: selectedCheckId,
        mode,
        userApproved: true
      })

      if (res.success && res.data) {
        setShowApprovalModal(false)
        setApprovalAcknowledged(false)
        if (window.api?.getVerificationHistory) {
          const histRes = await window.api.getVerificationHistory()
          if (histRes.success && histRes.data) {
            setVerificationHistory(histRes.data)
          }
        }
      } else {
        setVerificationError(res.error || 'Verification check execution failed.')
      }
    } catch (err) {
      setVerificationError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsRunningVerification(false)
    }
  }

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
          setImpactResult(null)
          setSelectedTarget(null)
          setChangeSet(null)
          setApplyResult(null)
          setRollbackResult(null)
          setProposalError(null)
          setCandidateContext(null)
          setDependencySyncState(null)
          setCandidateVerifyError(null)
          setSyncDepsOutput(null)
          loadVerificationData()
          loadModernizationTargets()
          loadHistoricalRuns()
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
        loadVerificationData()
        loadModernizationTargets()
        loadHistoricalRuns()
      } else {
        setScanError(res.error || 'Failed to re-scan project directory.')
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsScanning(false)
    }
  }

  const handleTargetNodeChange = async (newVersion: string): Promise<void> => {
    setTargetNodeVersion(newVersion)
    if (!project || !window.api?.analyzeCompatibility) return

    setIsAnalyzingTarget(true)
    try {
      const res: IPCResponse<CompatibilityReport> =
        await window.api.analyzeCompatibility(newVersion)
      if (res.success && res.data) {
        setProject((prev) => (prev ? { ...prev, compatibilityReport: res.data } : null))
      }
    } catch (err) {
      console.error('Failed to re-analyze compatibility for target Node version:', err)
    } finally {
      setIsAnalyzingTarget(false)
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

  const report = project?.compatibilityReport
  const inventory = report?.inventory

  const filteredFindings =
    report?.findings.filter((f) => {
      if (severityFilter === 'all') return true
      return f.severity === severityFilter
    }) || []

  return (
    <div className="app-container">
      {/* Header */}
      <header className="app-header">
        <div className="header-meta">
          <div className="header-badge">
            Milestone 8 • Evidence-Grounded Modernization Assistance
            {aiStatus ? ` (${aiStatus.provider}: ${aiStatus.model})` : ''}
          </div>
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
                <div className="state-title">Inspecting Project & Dependencies...</div>
                <div className="state-desc">
                  Safely resolving import trees, parsing package manifests, and evaluating
                  deterministic compatibility rules.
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
                  Select a local software project directory to inspect its dependency inventory,
                  relative import graph, and deterministic compatibility risks safely in read-only
                  mode.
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
                  <div className="meta-sub">Lockfile: {inventory?.lockfileType || 'none'}</div>
                </div>

                <div className="meta-card">
                  <div className="meta-label">Dependencies</div>
                  <div className="meta-value">
                    {inventory?.stats.totalDeclaredDeps || 0} declared
                  </div>
                  <div className="meta-sub">
                    {inventory?.stats.totalExternalPackages || 0} external packages used
                  </div>
                </div>

                <div className="meta-card">
                  <div className="meta-label">Source Imports</div>
                  <div className="meta-value">
                    {inventory?.stats.totalImportStatements || 0} imports
                  </div>
                  <div className="meta-sub">
                    Across {inventory?.stats.totalFilesParsed || 0} JS/TS files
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

              {/* Milestone 2: Compatibility Analysis & Dependency Inventory Panel */}
              <div className="analysis-panel">
                <div className="analysis-header-row">
                  <div>
                    <h4 className="panel-title">Compatibility & Dependency Inventory</h4>
                    <p className="panel-subtitle">
                      Deterministic, evidence-based rules evaluated against local files.
                    </p>
                  </div>
                  <div className="target-node-control">
                    <label className="target-node-label" htmlFor="target-node-select">
                      Target Node.js:
                    </label>
                    <select
                      id="target-node-select"
                      className="target-node-select"
                      value={targetNodeVersion}
                      onChange={(e) => handleTargetNodeChange(e.target.value)}
                      disabled={isAnalyzingTarget}
                    >
                      {TARGET_NODE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Sub-Navigation Tabs */}
                <div className="analysis-tabs">
                  <button
                    className={`tab-btn ${activeTab === 'findings' ? 'active' : ''}`}
                    onClick={() => setActiveTab('findings')}
                  >
                    Compatibility Findings ({report?.summary.totalFindings || 0})
                  </button>
                  <button
                    className={`tab-btn ${activeTab === 'declared' ? 'active' : ''}`}
                    onClick={() => setActiveTab('declared')}
                  >
                    Declared Dependencies ({inventory?.declaredDependencies.length || 0})
                  </button>
                  <button
                    className={`tab-btn ${activeTab === 'graph' ? 'active' : ''}`}
                    onClick={() => setActiveTab('graph')}
                  >
                    Import Graph & Imports ({inventory?.externalImports.length || 0})
                  </button>
                  <button
                    className={`tab-btn ${activeTab === 'verification' ? 'active' : ''}`}
                    onClick={() => setActiveTab('verification')}
                  >
                    Behavioral Verification ({verificationHistory?.baselines.length || 0})
                  </button>
                  <button
                    className={`tab-btn ${activeTab === 'planning' ? 'active' : ''}`}
                    onClick={() => setActiveTab('planning')}
                  >
                    Modernization Plan (
                    {suggestedTargets.length > 0 ? suggestedTargets.length : 'Plan'})
                  </button>
                  <button
                    className={`tab-btn ${activeTab === 'audit' ? 'active' : ''}`}
                    onClick={() => {
                      setActiveTab('audit')
                      loadHistoricalRuns()
                    }}
                  >
                    Audit & Evidence ({historicalRuns.length})
                  </button>
                </div>

                {/* TAB 1: Compatibility Findings */}
                {activeTab === 'findings' && (
                  <div className="tab-pane">
                    {/* Findings Filter Bar */}
                    <div className="findings-filter-bar">
                      <span className="filter-label">Filter:</span>
                      <button
                        className={`filter-chip ${severityFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setSeverityFilter('all')}
                      >
                        All ({report?.summary.totalFindings || 0})
                      </button>
                      <button
                        className={`filter-chip chip-error ${severityFilter === 'error' ? 'active' : ''}`}
                        onClick={() => setSeverityFilter('error')}
                      >
                        Errors ({report?.summary.errorsCount || 0})
                      </button>
                      <button
                        className={`filter-chip chip-warning ${severityFilter === 'warning' ? 'active' : ''}`}
                        onClick={() => setSeverityFilter('warning')}
                      >
                        Warnings ({report?.summary.warningsCount || 0})
                      </button>
                      <button
                        className={`filter-chip chip-info ${severityFilter === 'info' ? 'active' : ''}`}
                        onClick={() => setSeverityFilter('info')}
                      >
                        Info ({report?.summary.infoCount || 0})
                      </button>
                    </div>

                    {isAnalyzingTarget ? (
                      <div className="pane-loading">Re-evaluating compatibility rules...</div>
                    ) : filteredFindings.length === 0 ? (
                      <div className="empty-findings-box">
                        <div className="empty-check-icon">✓</div>
                        <div className="empty-findings-title">No Compatibility Risks Detected</div>
                        <div className="empty-findings-desc">
                          No deterministic conflicts found for target Node.js v{targetNodeVersion}.
                          Declared engines, relative imports, and module dependencies align with the
                          rules.
                        </div>
                      </div>
                    ) : (
                      <div className="findings-list">
                        {filteredFindings.map((finding) => (
                          <div
                            key={finding.id}
                            className={`finding-card severity-${finding.severity}`}
                          >
                            <div className="finding-header">
                              <div className="finding-badges">
                                <span className={`badge-severity badge-${finding.severity}`}>
                                  {finding.severity.toUpperCase()}
                                </span>
                                <span
                                  className={`badge-confidence badge-conf-${finding.confidence}`}
                                >
                                  {finding.confidence.toUpperCase()}
                                </span>
                                <span className="badge-rule">{finding.ruleId}</span>
                              </div>
                              {finding.file && (
                                <div className="finding-location" title={finding.file}>
                                  {finding.file}
                                  {finding.line ? `:${finding.line}` : ''}
                                </div>
                              )}
                            </div>

                            <h5 className="finding-title">{finding.title}</h5>
                            <p className="finding-explanation">{finding.explanation}</p>

                            <div className="finding-evidence-box">
                              <div className="evidence-title">Observed Evidence:</div>
                              <code className="evidence-code">{finding.evidence}</code>
                            </div>

                            <div className="finding-steps-box">
                              <div className="steps-title">Suggested Verification Steps:</div>
                              <div className="steps-text">{finding.suggestedSteps}</div>
                            </div>

                            {finding.limitations && (
                              <div className="finding-limitations-box">
                                <span className="limitations-label">Limitations:</span>{' '}
                                {finding.limitations}
                              </div>
                            )}

                            <div
                              style={{
                                marginTop: '0.75rem',
                                display: 'flex',
                                gap: '0.5rem',
                                alignItems: 'center'
                              }}
                            >
                              <button
                                className="btn-ai-action"
                                disabled={isLoadingAI}
                                onClick={() =>
                                  handleRequestAIAssistance({
                                    contextType: 'compatibility_finding',
                                    findingId: finding.id
                                  })
                                }
                              >
                                ✨ Explain Finding with AI
                              </button>
                            </div>

                            {activeAIContextType === 'compatibility_finding' &&
                              activeAIFindingId === finding.id &&
                              renderAIPanel('compatibility_finding', undefined, finding.id)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: Declared Dependencies */}
                {activeTab === 'declared' && (
                  <div className="tab-pane">
                    {/* Declared Engines Row */}
                    {inventory?.engines && Object.keys(inventory.engines).length > 0 && (
                      <div className="engines-box">
                        <span className="engines-label">Declared Engines:</span>
                        {Object.entries(inventory.engines).map(([k, v]) => (
                          <span key={k} className="engine-tag">
                            {k}: <code>{v}</code>
                          </span>
                        ))}
                      </div>
                    )}

                    {inventory?.declaredDependencies.length === 0 ? (
                      <div className="empty-sub">No dependencies declared in package.json.</div>
                    ) : (
                      <div className="deps-table-container">
                        <table className="deps-table">
                          <thead>
                            <tr>
                              <th>Package</th>
                              <th>Version Specifier</th>
                              <th>Category</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inventory?.declaredDependencies.map((dep) => (
                              <tr key={`${dep.category}-${dep.name}`}>
                                <td className="pkg-name-cell">{dep.name}</td>
                                <td className="pkg-version-cell">
                                  <code>{dep.version}</code>
                                </td>
                                <td>
                                  <span className={`cat-pill cat-${dep.category}`}>
                                    {dep.category}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: Import Graph & External Usages */}
                {activeTab === 'graph' && (
                  <div className="tab-pane">
                    {/* Unresolved Imports Alert */}
                    {inventory && inventory.unresolvedImports.length > 0 && (
                      <div className="danger-banner">
                        <span className="danger-icon">✕</span>
                        <span>
                          {inventory.unresolvedImports.length} unresolved relative import(s)
                          detected.
                        </span>
                      </div>
                    )}

                    {/* Cyclic Dependencies Alert */}
                    {inventory && inventory.cyclicImports.length > 0 && (
                      <div className="warning-banner">
                        <span className="warning-icon">↻</span>
                        <span>
                          {inventory.cyclicImports.length} circular dependency cycle(s) identified
                          among local files.
                        </span>
                      </div>
                    )}

                    <h5 className="sub-header-title">External Package Import Usage</h5>
                    {inventory?.externalImports.length === 0 ? (
                      <div className="empty-sub">No external package imports detected.</div>
                    ) : (
                      <div className="external-imports-grid">
                        {inventory?.externalImports.map((usage) => (
                          <div key={usage.packageName} className="usage-card">
                            <div className="usage-header">
                              <span className="usage-name">{usage.packageName}</span>
                              {usage.isDeclared ? (
                                <span
                                  className={`usage-decl-badge decl-${usage.declarationCategory}`}
                                >
                                  {usage.declarationCategory}
                                </span>
                              ) : (
                                <span className="usage-decl-badge undeclared">undeclared</span>
                              )}
                            </div>
                            <div className="usage-imported-by">
                              Imported in {usage.importedBy.length} location(s):
                              <ul className="usage-file-list">
                                {usage.importedBy.slice(0, 3).map((loc, idx) => (
                                  <li key={idx} className="usage-file-item">
                                    {loc.file}:{loc.line}
                                  </li>
                                ))}
                                {usage.importedBy.length > 3 && (
                                  <li className="usage-more">
                                    + {usage.importedBy.length - 3} more
                                  </li>
                                )}
                              </ul>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Builtin Modules Section */}
                    {inventory && inventory.importedBuiltins.length > 0 && (
                      <div className="builtins-section">
                        <h5 className="sub-header-title">Imported Node.js Built-in Modules</h5>
                        <div className="config-tags-grid">
                          {inventory.importedBuiltins.map((b) => (
                            <span key={b.name} className="config-tag">
                              node:{b.name} ({b.count})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 4: Baseline Capture & Behavioral Verification */}
                {activeTab === 'verification' && (
                  <div className="tab-pane verification-pane">
                    <div className="verification-intro-box">
                      <div className="vintro-text">
                        <h4 className="vintro-title">Behavioral Verification & Baseline Capture</h4>
                        <p className="vintro-desc">
                          Empirical safety layer that captures observable outputs, durations, and
                          exit codes produced by approved project verification commands. Test
                          candidate modernizations against your baseline to detect regressions.
                        </p>
                      </div>
                      <button
                        className="btn-secondary"
                        onClick={loadVerificationData}
                        title="Reload checks and history"
                      >
                        Refresh Verification
                      </button>
                    </div>

                    {/* Milestone 6: Candidate Verification & Evidence Panel */}
                    {(changeSet?.status === 'applied' || candidateContext) && (
                      <div className="candidate-verification-panel">
                        <div className="cv-header-row">
                          <div>
                            <div className="badge-type">Candidate Modernization State</div>
                            <h5 className="cv-panel-title">Candidate Verification & Evidence</h5>
                            <p className="cv-panel-sub">
                              Target:{' '}
                              <strong>
                                {changeSet?.target.title || candidateContext?.target.title}
                              </strong>{' '}
                              • ChangeSet:{' '}
                              <code>{changeSet?.id || candidateContext?.changeSetId}</code>
                            </p>
                          </div>
                          <div>
                            <button
                              className="btn-primary"
                              disabled={isVerifyingCandidate || isSyncingDeps}
                              onClick={handleRunCandidateVerification}
                            >
                              {isVerifyingCandidate ? (
                                <>
                                  <span className="btn-spinner" /> Verifying Candidate...
                                </>
                              ) : (
                                '▶ Run Candidate Verification'
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Dependency Synchronization Card */}
                        <div
                          className={`dep-sync-card status-${dependencySyncState?.status || 'unknown'}`}
                        >
                          <div className="dsc-header">
                            <span className="dsc-title">
                              Dependency Synchronization{' '}
                              {isLoadingSyncState && <span className="btn-spinner" />}
                            </span>
                            <span
                              className={`sync-status-badge badge-${dependencySyncState?.status || 'unknown'}`}
                            >
                              STATUS:{' '}
                              {(dependencySyncState?.status || 'UNKNOWN')
                                .replace('_', ' ')
                                .toUpperCase()}
                            </span>
                          </div>
                          <p className="dsc-desc">
                            {dependencySyncState?.details ||
                              'Evaluating installed dependency tree in node_modules against requested modernization target...'}
                          </p>

                          {dependencySyncState?.evidence &&
                            dependencySyncState.evidence.length > 0 && (
                              <div className="dsc-evidence-list">
                                {dependencySyncState.evidence.map((ev, i) => (
                                  <div key={i} className="dsc-ev-item font-mono text-small">
                                    <span className="ev-source">[{ev.source}]</span>{' '}
                                    <span>{ev.details}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                          {dependencySyncState?.status === 'not_synchronized' && (
                            <div className="dsc-sync-action-box">
                              <div className="sync-action-text text-small">
                                The package manifest was updated, but the installed dependency tree
                                in <code>node_modules</code> has not been synchronized.
                              </div>
                              <button
                                className="btn-secondary btn-small"
                                disabled={isSyncingDeps}
                                onClick={handleSyncDependencies}
                              >
                                {isSyncingDeps ? (
                                  <>
                                    <span className="btn-spinner" /> Running{' '}
                                    {project?.packageManager || 'npm'} install...
                                  </>
                                ) : (
                                  `⚡ Synchronize Dependencies (${project?.packageManager || 'npm'} install)`
                                )}
                              </button>
                            </div>
                          )}

                          {syncDepsOutput && showSyncOutput && (
                            <div className="sync-output-box font-mono text-small">
                              <div className="sync-output-header">
                                <span>Install Command Output</span>
                                <button
                                  className="btn-text-toggle"
                                  onClick={() => setShowSyncOutput(false)}
                                >
                                  Hide
                                </button>
                              </div>
                              <pre className="sync-output-pre">{syncDepsOutput}</pre>
                            </div>
                          )}
                        </div>

                        {candidateVerifyError && (
                          <div className="warning-banner error-banner">
                            <span className="warning-icon">✕</span>
                            <span>{candidateVerifyError}</span>
                          </div>
                        )}

                        {/* Candidate Verification Results (when executed) */}
                        {candidateContext && (
                          <div className="candidate-results-section">
                            {/* Final Outcome Banner */}
                            <div
                              className={`candidate-outcome-banner outcome-${candidateContext.outcome}`}
                            >
                              <div className="cob-header">
                                <span className="cob-label">Candidate Verification Outcome:</span>
                                <span className="cob-badge">
                                  {candidateContext.outcome.replace(/_/g, ' ').toUpperCase()}
                                </span>
                              </div>
                              <div className="cob-reason">{candidateContext.outcomeReason}</div>
                            </div>

                            <div
                              style={{
                                marginTop: '0.75rem',
                                marginBottom: '0.75rem',
                                display: 'flex',
                                gap: '0.5rem'
                              }}
                            >
                              <button
                                className="btn-ai-action"
                                disabled={isLoadingAI}
                                onClick={() =>
                                  handleRequestAIAssistance({
                                    contextType: 'verification_outcome',
                                    targetId: candidateContext.target.id,
                                    changeSetId: candidateContext.changeSetId
                                  })
                                }
                              >
                                ✨ Explain Verification Outcome with AI
                              </button>
                            </div>
                            {activeAIContextType === 'verification_outcome' &&
                              renderAIPanel('verification_outcome', candidateContext.target.id)}

                            {/* Checks Executed Comparison Table */}
                            {candidateContext.checksExecuted.length > 0 && (
                              <div className="cv-checks-table-wrapper">
                                <h6 className="cv-sub-title">Executed Verification Checks</h6>
                                <table className="comparison-table">
                                  <thead>
                                    <tr>
                                      <th>Check</th>
                                      <th>Baseline</th>
                                      <th>Candidate</th>
                                      <th>Duration</th>
                                      <th>Comparison</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {candidateContext.checksExecuted.map((ce, i) => (
                                      <tr key={i}>
                                        <td>
                                          <div className="font-semibold">{ce.check.name}</div>
                                          <code className="text-dim text-small">
                                            {ce.check.commandDisplay}
                                          </code>
                                        </td>
                                        <td>
                                          {ce.baseline ? (
                                            <span className={`status-pill ${ce.baseline.status}`}>
                                              {ce.baseline.status.toUpperCase()} (code{' '}
                                              {ce.baseline.exitCode ?? 'none'})
                                            </span>
                                          ) : (
                                            <span className="text-dim">No baseline</span>
                                          )}
                                        </td>
                                        <td>
                                          {ce.candidateRun ? (
                                            <span
                                              className={`status-pill ${ce.candidateRun.status}`}
                                            >
                                              {ce.candidateRun.status.toUpperCase()} (code{' '}
                                              {ce.candidateRun.exitCode ?? 'none'})
                                            </span>
                                          ) : (
                                            <span className="text-dim">Not run</span>
                                          )}
                                        </td>
                                        <td className="font-mono text-small">
                                          {ce.candidateRun
                                            ? `${ce.candidateRun.durationMs}ms`
                                            : '—'}
                                        </td>
                                        <td>
                                          <span className={`comp-badge ${ce.outcome}`}>
                                            {ce.outcome.replace(/_/g, ' ').toUpperCase()}
                                          </span>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            {/* Structured Evidence Trail */}
                            {candidateContext.evidence.length > 0 && (
                              <div className="evidence-trail-section">
                                <h6 className="cv-sub-title">Structured Evidence Trail</h6>
                                <div className="evidence-trail-grid">
                                  {candidateContext.evidence.map((item) => (
                                    <div
                                      key={item.id}
                                      className={`evidence-card severity-${item.severity}`}
                                    >
                                      <div className="ec-top">
                                        <span className="ec-title">{item.title}</span>
                                        <span className="ec-source font-mono">
                                          Source: {item.source}
                                        </span>
                                      </div>
                                      <div className="ec-row">
                                        <strong className="ec-label">Observation:</strong>
                                        <span className="ec-val">{item.observation}</span>
                                      </div>
                                      <div className="ec-row">
                                        <strong className="ec-label">Why it matters:</strong>
                                        <span className="ec-val">{item.whyItMatters}</span>
                                      </div>
                                      {item.limitation && (
                                        <div className="ec-row limitation-row">
                                          <strong className="ec-label">Limitation:</strong>
                                          <span className="ec-val">{item.limitation}</span>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Limitations Box */}
                            {candidateContext.limitations.length > 0 && (
                              <div className="verification-limitations-box">
                                <div className="vlim-title">
                                  <span className="vlim-icon">ℹ</span>
                                  <strong>
                                    Candidate Verification Limitations & Boundary Scope:
                                  </strong>
                                </div>
                                <ul className="vlim-list">
                                  {candidateContext.limitations.map((lim, idx) => (
                                    <li key={idx}>{lim}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Section 1: Available Verification Checks */}
                    <div className="verification-section">
                      <h5 className="sub-header-title">1. Available Verification Checks</h5>
                      <div className="verification-checks-grid">
                        {verificationChecks.map((check) => {
                          const baselinesForThis = (verificationHistory?.baselines || []).filter(
                            (b) => b.checkId === check.id
                          )
                          const latestBase = baselinesForThis[baselinesForThis.length - 1]
                          const isSelected = selectedCheckId === check.id

                          return (
                            <div
                              key={check.id}
                              className={`vcheck-card ${isSelected ? 'selected' : ''} ${!check.isAvailable ? 'disabled' : ''}`}
                              onClick={() => {
                                if (check.isAvailable) setSelectedCheckId(check.id)
                              }}
                            >
                              <div className="vcheck-top">
                                <span className="vcheck-name">{check.name}</span>
                                <div className="vcheck-badges">
                                  {check.isAvailable ? (
                                    <span className="badge-avail available">Available</span>
                                  ) : (
                                    <span
                                      className="badge-avail unavailable"
                                      title={check.availabilityReason}
                                    >
                                      Unavailable
                                    </span>
                                  )}
                                  {check.requiresApproval && (
                                    <span className="badge-approval">Requires Approval</span>
                                  )}
                                </div>
                              </div>

                              <p className="vcheck-desc">{check.description}</p>

                              <div className="vcheck-cmd-box">
                                <span className="cmd-label">Command:</span>
                                <code className="cmd-code">{check.commandDisplay}</code>
                              </div>

                              <div className="vcheck-meta-row">
                                <span className="vcheck-meta-item">
                                  Timeout: {check.timeoutMs / 1000}s
                                </span>
                                <span className="vcheck-meta-item">
                                  {latestBase ? (
                                    <span className="has-baseline-tag">
                                      Baseline: {latestBase.status.toUpperCase()} (
                                      {latestBase.exitCode ?? 'none'})
                                    </span>
                                  ) : (
                                    <span className="no-baseline-tag">No baseline</span>
                                  )}
                                </span>
                              </div>

                              <div className="vcheck-actions">
                                <button
                                  className="btn-primary vcheck-btn"
                                  disabled={!check.isAvailable}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setSelectedCheckId(check.id)
                                    setApprovalAcknowledged(false)
                                    setVerificationError(null)
                                    setShowApprovalModal(true)
                                  }}
                                >
                                  Review & Execute...
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    {/* Section 2: Observable Pipeline & Comparison View */}
                    {(() => {
                      const activeCheck = verificationChecks.find((c) => c.id === selectedCheckId)
                      const baselinesForCheck = (verificationHistory?.baselines || []).filter(
                        (b) => b.checkId === selectedCheckId
                      )
                      const activeBaseline = baselinesForCheck[baselinesForCheck.length - 1]

                      const candidatesForCheck = (verificationHistory?.candidateRuns || []).filter(
                        (c) => c.checkId === selectedCheckId
                      )
                      const activeCandidate = candidatesForCheck[candidatesForCheck.length - 1]

                      const activeComparison =
                        verificationHistory?.latestComparisons[selectedCheckId]

                      return (
                        <div className="verification-section">
                          <div className="section-title-row">
                            <h5 className="sub-header-title">
                              2. Verification Pipeline & Comparison (
                              {activeCheck?.name || selectedCheckId})
                            </h5>
                          </div>

                          {!activeBaseline ? (
                            <div className="no-baseline-box">
                              <div className="no-base-icon">🛡️</div>
                              <h5 className="no-base-title">No Baseline Captured for this Check</h5>
                              <p className="no-base-desc">
                                Capture an immutable baseline snapshot of observable check outputs
                                before modifying your codebase.
                              </p>
                              {activeCheck?.isAvailable && (
                                <button
                                  className="btn-primary"
                                  onClick={() => {
                                    setApprovalAcknowledged(false)
                                    setVerificationError(null)
                                    setShowApprovalModal(true)
                                  }}
                                >
                                  Capture Baseline for {activeCheck.name}
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="pipeline-container">
                              {/* Pipeline Cards: Baseline -> Candidate */}
                              <div className="pipeline-flow-cards">
                                {/* BASELINE CARD */}
                                <div className="pipeline-card baseline-card">
                                  <div className="pcard-header">
                                    <span className="pcard-badge baseline-tag">BASELINE</span>
                                    <span
                                      className={`pcard-status-badge status-${activeBaseline.status}`}
                                    >
                                      {activeBaseline.status.toUpperCase()}
                                    </span>
                                  </div>

                                  <div className="pcard-body">
                                    <div className="pcard-row">
                                      <span className="pcard-label">Command:</span>
                                      <code className="pcard-code">
                                        {activeBaseline.commandDisplay}
                                      </code>
                                    </div>
                                    <div className="pcard-row">
                                      <span className="pcard-label">Exit Code:</span>
                                      <span className="pcard-val font-mono">
                                        {activeBaseline.exitCode ?? 'none'}
                                      </span>
                                    </div>
                                    <div className="pcard-row">
                                      <span className="pcard-label">Duration:</span>
                                      <span className="pcard-val">
                                        {(activeBaseline.durationMs / 1000).toFixed(2)}s (
                                        {activeBaseline.durationMs}ms)
                                      </span>
                                    </div>
                                    <div className="pcard-row">
                                      <span className="pcard-label">Environment:</span>
                                      <span className="pcard-val">
                                        Node.js v{activeBaseline.environment.nodeVersion} (
                                        {activeBaseline.environment.platform})
                                      </span>
                                    </div>
                                    <div className="pcard-row">
                                      <span className="pcard-label">Captured At:</span>
                                      <span className="pcard-val">
                                        {new Date(activeBaseline.timestamp).toLocaleTimeString()}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="pcard-footer">
                                    <button
                                      className="btn-secondary btn-small"
                                      onClick={() => {
                                        setViewingOutputRecord(activeBaseline)
                                        setOutputTab('stdout')
                                      }}
                                    >
                                      Inspect Output ({activeBaseline.stdout.length} B)
                                    </button>
                                  </div>
                                </div>

                                {/* PIPELINE ARROW */}
                                <div className="pipeline-connector">
                                  <div className="connector-arrow">➔</div>
                                  <div className="connector-label">Compare Behavior</div>
                                </div>

                                {/* CANDIDATE CARD */}
                                <div className="pipeline-card candidate-card">
                                  <div className="pcard-header">
                                    <span className="pcard-badge candidate-tag">CANDIDATE</span>
                                    {activeCandidate ? (
                                      <span
                                        className={`pcard-status-badge status-${activeCandidate.status}`}
                                      >
                                        {activeCandidate.status.toUpperCase()}
                                      </span>
                                    ) : (
                                      <span className="pcard-status-badge status-awaiting">
                                        AWAITING RUN
                                      </span>
                                    )}
                                  </div>

                                  {activeCandidate ? (
                                    <>
                                      <div className="pcard-body">
                                        <div className="pcard-row">
                                          <span className="pcard-label">Command:</span>
                                          <code className="pcard-code">
                                            {activeCandidate.commandDisplay}
                                          </code>
                                        </div>
                                        <div className="pcard-row">
                                          <span className="pcard-label">Exit Code:</span>
                                          <span className="pcard-val font-mono">
                                            {activeCandidate.exitCode ?? 'none'}
                                          </span>
                                        </div>
                                        <div className="pcard-row">
                                          <span className="pcard-label">Duration:</span>
                                          <span className="pcard-val">
                                            {(activeCandidate.durationMs / 1000).toFixed(2)}s (
                                            {activeCandidate.durationMs}ms)
                                          </span>
                                        </div>
                                        <div className="pcard-row">
                                          <span className="pcard-label">Environment:</span>
                                          <span className="pcard-val">
                                            Node.js v{activeCandidate.environment.nodeVersion} (
                                            {activeCandidate.environment.platform})
                                          </span>
                                        </div>
                                        <div className="pcard-row">
                                          <span className="pcard-label">Executed At:</span>
                                          <span className="pcard-val">
                                            {new Date(
                                              activeCandidate.timestamp
                                            ).toLocaleTimeString()}
                                          </span>
                                        </div>
                                      </div>

                                      <div className="pcard-footer">
                                        <button
                                          className="btn-secondary btn-small"
                                          onClick={() => {
                                            setViewingOutputRecord(activeCandidate)
                                            setOutputTab('stdout')
                                          }}
                                        >
                                          Inspect Output ({activeCandidate.stdout.length} B)
                                        </button>
                                      </div>
                                    </>
                                  ) : (
                                    <div className="pcard-empty-candidate">
                                      <p className="empty-cand-text">
                                        No candidate run executed yet. Make code updates in your
                                        project, then execute a candidate run to compare results.
                                      </p>
                                      <button
                                        className="btn-primary btn-small"
                                        onClick={() => {
                                          setApprovalAcknowledged(false)
                                          setVerificationError(null)
                                          setShowApprovalModal(true)
                                        }}
                                      >
                                        Run Candidate Verification...
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>

                              {/* COMPARISON VERDICT & EVIDENCE SECTION */}
                              {activeComparison && (
                                <div
                                  className={`comparison-verdict-box verdict-${activeComparison.status}`}
                                >
                                  <div className="verdict-header">
                                    <div className="verdict-title-group">
                                      <span
                                        className={`verdict-badge badge-${activeComparison.status}`}
                                      >
                                        {activeComparison.status.replace('_', ' ').toUpperCase()}
                                      </span>
                                      <span className="verdict-output-match">
                                        Output:{' '}
                                        {activeComparison.outputStatus
                                          .replace('_', ' ')
                                          .toUpperCase()}
                                      </span>
                                    </div>
                                    <span className="verdict-duration-diff">
                                      Duration Delta:{' '}
                                      {activeComparison.durationDiffMs >= 0 ? '+' : ''}
                                      {activeComparison.durationDiffMs}ms
                                    </span>
                                  </div>

                                  <div className="verdict-action-box">
                                    <strong>Suggested Action:</strong>{' '}
                                    {activeComparison.suggestedAction}
                                  </div>

                                  {/* Evidence Trail */}
                                  <div className="verdict-evidence-section">
                                    <h6 className="evidence-header-title">
                                      Observed Evidence Trail
                                    </h6>
                                    <ul className="evidence-list">
                                      {activeComparison.evidence.map((item, idx) => (
                                        <li key={idx} className="evidence-item">
                                          {item}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>

                                  {/* Output Snippets Comparison */}
                                  {activeComparison.stdoutSnippet && (
                                    <div className="snippets-section">
                                      <h6 className="evidence-header-title">
                                        Stdout Output Snippet Comparison
                                      </h6>
                                      <div className="snippets-grid">
                                        <div className="snippet-box">
                                          <div className="snippet-title">Baseline Snippet:</div>
                                          <pre className="snippet-pre">
                                            {activeComparison.stdoutSnippet.baseline ||
                                              '(empty stdout)'}
                                          </pre>
                                        </div>
                                        <div className="snippet-box">
                                          <div className="snippet-title">Candidate Snippet:</div>
                                          <pre className="snippet-pre">
                                            {activeComparison.stdoutSnippet.candidate ||
                                              '(empty stdout)'}
                                          </pre>
                                        </div>
                                      </div>
                                    </div>
                                  )}

                                  {/* Explicit Limitations Callout */}
                                  <div className="verdict-limitations-box">
                                    <span className="lim-icon">⚠️</span>
                                    <div className="lim-content">
                                      <strong>Behavioral Verification Limitations:</strong>
                                      <ul className="lim-list">
                                        {activeComparison.limitations.map((lim, idx) => (
                                          <li key={idx}>{lim}</li>
                                        ))}
                                      </ul>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })()}

                    {/* Section 3: Verification History Log */}
                    <div className="verification-section">
                      <h5 className="sub-header-title">3. Verification History Log</h5>
                      {!verificationHistory ||
                      (verificationHistory.baselines.length === 0 &&
                        verificationHistory.candidateRuns.length === 0) ? (
                        <div className="empty-sub">No verification runs recorded yet.</div>
                      ) : (
                        <div className="vhistory-table-wrapper">
                          <table className="dep-table vhistory-table">
                            <thead>
                              <tr>
                                <th>Type</th>
                                <th>Check Name</th>
                                <th>Status</th>
                                <th>Exit Code</th>
                                <th>Duration</th>
                                <th>Timestamp</th>
                                <th>Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              {verificationHistory.baselines.map((b) => (
                                <tr key={b.id}>
                                  <td>
                                    <span className="pcard-badge baseline-tag">Baseline</span>
                                  </td>
                                  <td>
                                    <strong>{b.checkName}</strong>
                                    <div className="font-mono text-muted text-small">
                                      {b.commandDisplay}
                                    </div>
                                  </td>
                                  <td>
                                    <span className={`status-pill status-${b.status}`}>
                                      {b.status.toUpperCase()}
                                    </span>
                                  </td>
                                  <td className="font-mono">{b.exitCode ?? 'none'}</td>
                                  <td>{b.durationMs}ms</td>
                                  <td>{new Date(b.timestamp).toLocaleString()}</td>
                                  <td>
                                    <button
                                      className="btn-text-action"
                                      onClick={() => {
                                        setViewingOutputRecord(b)
                                        setOutputTab('stdout')
                                      }}
                                    >
                                      View Output
                                    </button>
                                  </td>
                                </tr>
                              ))}
                              {verificationHistory.candidateRuns.map((c) => (
                                <tr key={c.id}>
                                  <td>
                                    <span className="pcard-badge candidate-tag">Candidate</span>
                                  </td>
                                  <td>
                                    <strong>{c.checkName}</strong>
                                    <div className="font-mono text-muted text-small">
                                      {c.commandDisplay}
                                    </div>
                                  </td>
                                  <td>
                                    <span className={`status-pill status-${c.status}`}>
                                      {c.status.toUpperCase()}
                                    </span>
                                  </td>
                                  <td className="font-mono">{c.exitCode ?? 'none'}</td>
                                  <td>{c.durationMs}ms</td>
                                  <td>{new Date(c.timestamp).toLocaleString()}</td>
                                  <td>
                                    <button
                                      className="btn-text-action"
                                      onClick={() => {
                                        setViewingOutputRecord(c)
                                        setOutputTab('stdout')
                                      }}
                                    >
                                      View Output
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 5: Modernization Impact Analysis & Migration Planning */}
                {activeTab === 'planning' && (
                  <div className="tab-pane planning-pane">
                    {/* Header intro */}
                    <div className="planning-intro-box">
                      <div className="pintro-text">
                        <h4 className="pintro-title">Modernization Impact & Migration Planning</h4>
                        <p className="pintro-desc">
                          Forecast the blast radius of proposed dependency, runtime, or package
                          migrations across direct and downstream source files, configuration files,
                          and verification surfaces before making changes.
                        </p>
                      </div>
                      <div className="read-only-safety-pill">🛡️ Read-Only Analysis Layer</div>
                    </div>

                    {/* Section 1: Target Selector */}
                    <div className="planning-section">
                      <h5 className="sub-header-title">1. Select Modernization Target</h5>
                      <div className="target-selection-card">
                        <div className="preset-targets-label">Detected Modernization Targets:</div>
                        <div className="target-chips-row">
                          {suggestedTargets.map((tgt) => (
                            <button
                              key={tgt.id}
                              className={`target-chip ${selectedTarget?.id === tgt.id ? 'active' : ''}`}
                              onClick={() => {
                                setSelectedTarget(tgt)
                                handleRunImpactAnalysis(tgt)
                              }}
                            >
                              <span className="tgt-chip-type">
                                {tgt.type === 'runtime_upgrade'
                                  ? '⚡ RUNTIME'
                                  : tgt.type === 'package_replacement'
                                    ? '🔄 REPLACE'
                                    : '📦 UPGRADE'}
                              </span>
                              <span className="tgt-chip-title">{tgt.title}</span>
                              <span className="tgt-chip-version font-mono">
                                {tgt.currentVersion} ➔ {tgt.targetVersion}
                              </span>
                            </button>
                          ))}
                        </div>

                        <div style={{ marginTop: '0.75rem', display: 'flex', gap: '0.5rem' }}>
                          <button
                            className="btn-ai-action"
                            disabled={isLoadingAI}
                            onClick={() =>
                              handleRequestAIAssistance({ contextType: 'target_prioritization' })
                            }
                          >
                            ✨ Prioritize Targets with AI
                          </button>
                        </div>
                        {activeAIContextType === 'target_prioritization' &&
                          renderAIPanel('target_prioritization')}

                        {/* Custom target toggle / form */}
                        <div className="custom-target-box">
                          <div className="custom-target-title">
                            Or Configure Custom Modernization Target:
                          </div>
                          <div className="custom-target-grid">
                            <div className="cform-field">
                              <label className="cform-label">Migration Type</label>
                              <select
                                className="cform-select"
                                value={customTargetType}
                                onChange={(e) =>
                                  setCustomTargetType(e.target.value as ModernizationTargetType)
                                }
                              >
                                <option value="dependency_upgrade">Dependency Upgrade</option>
                                <option value="runtime_upgrade">Node.js Runtime Upgrade</option>
                                <option value="package_replacement">Package Replacement</option>
                              </select>
                            </div>

                            <div className="cform-field">
                              <label className="cform-label">
                                {customTargetType === 'runtime_upgrade'
                                  ? 'Runtime'
                                  : 'Package Name'}
                              </label>
                              <input
                                type="text"
                                className="cform-input"
                                placeholder={
                                  customTargetType === 'runtime_upgrade' ? 'node' : 'e.g. react'
                                }
                                value={customTargetPackage}
                                onChange={(e) => setCustomTargetPackage(e.target.value)}
                              />
                            </div>

                            <div className="cform-field">
                              <label className="cform-label">Current Version</label>
                              <input
                                type="text"
                                className="cform-input"
                                placeholder="e.g. ^18.2.0"
                                value={customCurrentVersion}
                                onChange={(e) => setCustomCurrentVersion(e.target.value)}
                              />
                            </div>

                            <div className="cform-field">
                              <label className="cform-label">Target Version</label>
                              <input
                                type="text"
                                className="cform-input"
                                placeholder="e.g. ^19.0.0"
                                value={customTargetVersion}
                                onChange={(e) => setCustomTargetVersion(e.target.value)}
                              />
                            </div>
                          </div>

                          <button
                            className="btn-primary custom-analyze-btn"
                            disabled={
                              isAnalyzingImpact ||
                              !customTargetVersion.trim() ||
                              (!customTargetPackage.trim() &&
                                customTargetType !== 'runtime_upgrade')
                            }
                            onClick={() => {
                              const customTarget: ModernizationTarget = {
                                id: `custom_${Date.now()}`,
                                type: customTargetType,
                                title: `${customTargetType === 'runtime_upgrade' ? 'Node.js' : customTargetPackage} Upgrade to ${customTargetVersion}`,
                                description: 'Custom user-specified modernization target',
                                packageName: customTargetPackage.trim() || undefined,
                                currentVersion: customCurrentVersion.trim() || 'unknown',
                                targetVersion: customTargetVersion.trim()
                              }
                              setSelectedTarget(customTarget)
                              handleRunImpactAnalysis(customTarget)
                            }}
                          >
                            {isAnalyzingImpact ? 'Analyzing Impact...' : 'Analyze Custom Target'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Section 2: Impact Analysis & Overview */}
                    {impactResult && (
                      <>
                        <div className="planning-section">
                          <div className="section-title-row">
                            <h5 className="sub-header-title">
                              2. Modernization Impact Forecast: {impactResult.impact.target.title}
                            </h5>
                            <span className="impact-version-pill font-mono">
                              {impactResult.impact.target.currentVersion} ➔{' '}
                              {impactResult.impact.target.targetVersion}
                            </span>
                          </div>

                          <div
                            style={{
                              marginTop: '0.75rem',
                              marginBottom: '0.75rem',
                              display: 'flex',
                              gap: '0.5rem'
                            }}
                          >
                            <button
                              className="btn-ai-action"
                              disabled={isLoadingAI || !impactResult?.impact?.target}
                              onClick={() =>
                                handleRequestAIAssistance({
                                  contextType: 'target_impact',
                                  targetId: impactResult.impact.target.id
                                })
                              }
                            >
                              ✨ Explain Target & Strategy with AI
                            </button>
                          </div>
                          {activeAIContextType === 'target_impact' &&
                            activeAITargetId === impactResult.impact.target.id &&
                            renderAIPanel('target_impact', impactResult.impact.target.id)}

                          {/* Coverage Scope & Boundary Notice */}
                          <div className="coverage-boundary-banner">
                            <div className="cbb-header">
                              <span className="cbb-pill">
                                Bounded Local Scope (Max Depth:{' '}
                                {impactResult.impact.coverageScope?.maxDepth ?? 3})
                              </span>
                              {impactResult.impact.coverageScope?.hasDeeperNodesOmitted && (
                                <span className="cbb-warning-pill">
                                  ⚠️ Deeper downstream dependents beyond depth 3 omitted
                                </span>
                              )}
                            </div>
                            <p className="cbb-desc">
                              {impactResult.impact.coverageScope?.disclaimer ||
                                'Local module graph traversal is strictly bounded to 3 hops from direct call-sites. External package internals, dynamic imports, and dependencies beyond depth 3 are not scanned. This analysis does not claim complete or exhaustive impact coverage.'}
                            </p>
                          </div>

                          {/* Impact Metrics Cards */}
                          <div className="impact-metrics-grid">
                            <div className="impact-metric-card">
                              <div className="im-value">
                                {impactResult.impact.totalAffectedFiles}
                              </div>
                              <div className="im-label">Identified Affected Files (Depth ≤ 3)</div>
                              <div className="im-sub">
                                Bounded local scan (does not imply complete coverage)
                              </div>
                            </div>
                            <div className="impact-metric-card border-high">
                              <div className="im-value text-error">
                                {impactResult.impact.severityBreakdown.high}
                              </div>
                              <div className="im-label">High Severity Risks</div>
                              <div className="im-sub">Breaking changes & active deprecations</div>
                            </div>
                            <div className="impact-metric-card border-medium">
                              <div className="im-value text-warning">
                                {impactResult.impact.severityBreakdown.medium}
                              </div>
                              <div className="im-label">Medium Risks</div>
                              <div className="im-sub">Potential API contract & config shifts</div>
                            </div>
                            <div className="impact-metric-card border-low">
                              <div className="im-value text-accent">
                                {impactResult.impact.severityBreakdown.low}
                              </div>
                              <div className="im-label">Low / Backwards Compatible</div>
                              <div className="im-sub">Minor updates & downstream consumers</div>
                            </div>
                            <div className="impact-metric-card border-unverified">
                              <div className="im-value text-purple">
                                {impactResult.impact.severityBreakdown.unverified}
                              </div>
                              <div className="im-label">Unverified Invariants</div>
                              <div className="im-sub">Undeclared packages & missing evidence</div>
                            </div>
                          </div>

                          {/* Filter Bar */}
                          <div className="impact-filter-bar">
                            <span className="filter-label">Filter Impact Points:</span>
                            <button
                              className={`filter-chip ${impactFilter === 'all' ? 'active' : ''}`}
                              onClick={() => setImpactFilter('all')}
                            >
                              All Points ({impactResult.impact.items.length})
                            </button>
                            <button
                              className={`filter-chip ${impactFilter === 'direct' ? 'active' : ''}`}
                              onClick={() => setImpactFilter('direct')}
                            >
                              Direct Imports ({impactResult.impact.directImportCount})
                            </button>
                            <button
                              className={`filter-chip ${impactFilter === 'indirect' ? 'active' : ''}`}
                              onClick={() => setImpactFilter('indirect')}
                            >
                              Downstream Dependents ({impactResult.impact.indirectDependentCount})
                            </button>
                            <button
                              className={`filter-chip ${impactFilter === 'manifest' ? 'active' : ''}`}
                              onClick={() => setImpactFilter('manifest')}
                            >
                              Manifest & Peers (
                              {
                                impactResult.impact.items.filter(
                                  (i) =>
                                    i.category === 'manifest_declaration' ||
                                    i.category === 'peer_dependency'
                                ).length
                              }
                              )
                            </button>
                          </div>

                          {/* Impact Items List */}
                          <div className="impact-items-list">
                            {impactResult.impact.items
                              .filter((item) => {
                                if (impactFilter === 'all') return true
                                if (impactFilter === 'direct')
                                  return item.category === 'direct_import'
                                if (impactFilter === 'indirect')
                                  return item.category === 'indirect_dependent'
                                if (impactFilter === 'manifest')
                                  return (
                                    item.category === 'manifest_declaration' ||
                                    item.category === 'peer_dependency'
                                  )
                                return true
                              })
                              .map((item) => {
                                const isExpanded = expandedImpactId === item.id
                                return (
                                  <div
                                    key={item.id}
                                    className={`impact-card severity-${item.severity}`}
                                    onClick={() => setExpandedImpactId(isExpanded ? null : item.id)}
                                  >
                                    <div className="icard-header">
                                      <div className="icard-target-group">
                                        <span className={`cat-pill cat-${item.category}`}>
                                          {item.category.replace('_', ' ').toUpperCase()}
                                        </span>
                                        <span className="icard-target font-mono">
                                          {item.target}
                                        </span>
                                        {item.line && (
                                          <span className="icard-line">:{item.line}</span>
                                        )}
                                        {item.depth > 0 && (
                                          <span className="depth-badge">Depth {item.depth}</span>
                                        )}
                                      </div>
                                      <div className="icard-badges">
                                        <span className={`badge-severity badge-${item.severity}`}>
                                          {item.severity.toUpperCase()}
                                        </span>
                                        <span
                                          className={`badge-confidence badge-conf-${item.confidence}`}
                                        >
                                          {item.confidence.toUpperCase()}
                                        </span>
                                      </div>
                                    </div>

                                    <div className="icard-desc">{item.explanation}</div>

                                    {item.dependencyChain && item.dependencyChain.length > 1 && (
                                      <div className="icard-chain-row">
                                        <span className="chain-label">Dependency Path:</span>
                                        <span className="chain-path font-mono">
                                          {item.dependencyChain.join(' ➔ ')}
                                        </span>
                                      </div>
                                    )}

                                    {isExpanded && (
                                      <div className="icard-details">
                                        <div className="idetail-row">
                                          <span className="idetail-label">Observed Evidence:</span>
                                          <code className="idetail-code">{item.evidence}</code>
                                        </div>
                                        <div className="idetail-row">
                                          <span className="idetail-label">Impact Reason:</span>
                                          <span className="idetail-val">{item.reason}</span>
                                        </div>
                                        <div className="idetail-row">
                                          <span className="idetail-label">
                                            Recommended Verification Checks:
                                          </span>
                                          <div className="rec-checks-row">
                                            {item.recommendedChecks.length > 0 ? (
                                              item.recommendedChecks.map((chk) => (
                                                <span key={chk} className="rec-check-tag">
                                                  ✓ {chk.replace('check:', '').toUpperCase()}
                                                </span>
                                              ))
                                            ) : (
                                              <span className="text-dim">Standard review</span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )
                              })}
                          </div>
                        </div>

                        {/* Section 3: Deterministic Step-by-Step Migration Plan */}
                        <div className="planning-section">
                          <div className="section-title-row">
                            <h5 className="sub-header-title">
                              3. Recommended Migration Roadmap Framework
                            </h5>
                            <span
                              className={`plan-risk-badge badge-${impactResult.plan.riskAssessment.overallRisk}`}
                            >
                              Overall Risk:{' '}
                              {impactResult.plan.riskAssessment.overallRisk.toUpperCase()}
                            </span>
                          </div>

                          {/* Completeness Disclaimer Banner */}
                          <div className="framework-notice-banner">
                            <span className="fnb-icon">📋</span>
                            <div className="fnb-text">
                              <strong>Roadmap Framework Notice:</strong>{' '}
                              {impactResult.plan.completenessNotice ||
                                'This roadmap provides a generalized, verification-first framework. It does not claim project-specific completeness. Custom deployment steps, environment variables, database migrations, CI/CD pipeline triggers, and undocumented runtime behaviors must be evaluated independently.'}
                            </div>
                          </div>

                          <div className="plan-summary-banner">
                            <div className="plan-summary-text">{impactResult.plan.summary}</div>
                            <div className="plan-rationale-text font-italic text-muted">
                              {impactResult.plan.riskAssessment.rationale}
                            </div>
                          </div>

                          <div className="migration-steps-flow">
                            {impactResult.plan.steps.map((step) => (
                              <div
                                key={step.stepNumber}
                                className={`mstep-card ${step.isApplicable === false ? 'not-applicable' : ''}`}
                              >
                                <div className="mstep-left">
                                  <div className="mstep-number">{step.stepNumber}</div>
                                  <div className="mstep-connector" />
                                </div>
                                <div className="mstep-content">
                                  <div className="mstep-top">
                                    <h6 className="mstep-title">{step.title}</h6>
                                    <div className="mstep-badges-row">
                                      <span className="mstep-category-pill">
                                        {step.category.replace('_', ' ').toUpperCase()}
                                      </span>
                                      {step.isApplicable === false && (
                                        <span className="mstep-na-pill">NOT APPLICABLE</span>
                                      )}
                                    </div>
                                  </div>

                                  <p className="mstep-desc">{step.description}</p>

                                  <div className="mstep-rationale-box">
                                    <strong>Why this step exists:</strong> {step.rationale}
                                  </div>

                                  <div className="mstep-guidance-box">
                                    <strong>Action Guidance:</strong> {step.guidance}
                                  </div>

                                  <div className="mstep-footer">
                                    <div className="mstep-checks-row">
                                      <span className="mstep-checks-label">
                                        Required Verification:
                                      </span>
                                      {step.requiredChecks.length > 0 ? (
                                        step.requiredChecks.map((chk) => (
                                          <span key={chk} className="mstep-check-badge">
                                            🛡️ {chk.replace('check:', '').toUpperCase()}
                                          </span>
                                        ))
                                      ) : (
                                        <span className="text-dim text-small">Manual Review</span>
                                      )}
                                    </div>

                                    {step.category === 'verification_baseline' && (
                                      <button
                                        className="btn-primary btn-small"
                                        onClick={() => setActiveTab('verification')}
                                      >
                                        Go to Verification Tab ➔
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Section 4: Controlled Modernization Change Pipeline (Milestone 5) */}
                        <div className="planning-section">
                          <div className="section-title-row">
                            <h5 className="sub-header-title">
                              4. Controlled Modernization Execution Pipeline
                            </h5>
                            <button
                              className="btn-primary"
                              disabled={isGeneratingProposal || isApplyingChanges || isRollingBack}
                              onClick={() => handleGenerateChangeProposal()}
                            >
                              {isGeneratingProposal ? (
                                <>
                                  <span className="btn-spinner" /> Generating Proposal...
                                </>
                              ) : (
                                '⚡ Generate Change Proposal'
                              )}
                            </button>
                          </div>

                          {proposalError && (
                            <div className="alert-box alert-error">
                              <span className="alert-icon">⚠️</span>
                              <div className="alert-body">
                                <strong>Change Execution Notice:</strong> {proposalError}
                              </div>
                            </div>
                          )}

                          {!changeSet && !proposalError && (
                            <div className="empty-sub-card">
                              <p className="empty-text">
                                Review the impact analysis above, then click{' '}
                                <strong>Generate Change Proposal</strong> to compute an exact,
                                deterministic changeset for{' '}
                                <code>{selectedTarget?.title || 'the selected target'}</code>.
                              </p>
                              <p className="empty-sub-note text-dim">
                                Strict Security: No files are modified without explicit user
                                approval. All changes require human review of exact diffs.
                              </p>
                            </div>
                          )}

                          {changeSet && (
                            <div className="changeset-container">
                              {/* Target & Status Header */}
                              <div className="changeset-header-card">
                                <div className="cs-header-left">
                                  <span className={`cs-status-badge status-${changeSet.status}`}>
                                    {changeSet.status.replace('_', ' ').toUpperCase()}
                                  </span>
                                  <span className="cs-target-label">
                                    Target: <strong>{changeSet.target.title}</strong> (
                                    {changeSet.target.currentVersion} ➔{' '}
                                    {changeSet.target.targetVersion})
                                  </span>
                                </div>
                                <div className="cs-meta-info font-mono text-dim">
                                  ID: {changeSet.id.slice(0, 16)}... |{' '}
                                  {new Date(changeSet.createdAt).toLocaleTimeString()}
                                </div>
                              </div>

                              {/* Unsupported Notice */}
                              {changeSet.supportStatus === 'unsupported' && (
                                <div className="alert-box alert-warning">
                                  <span className="alert-icon">ℹ️</span>
                                  <div className="alert-body">
                                    <strong>Target Unsupported for Automated Modernization:</strong>{' '}
                                    {changeSet.unsupportedReason ||
                                      'This modernization target requires manual source refactoring or is not present in the package manifest. Automated changeset generation was safely bypassed.'}
                                  </div>
                                </div>
                              )}

                              {/* Lockfile Inconsistency Notice */}
                              {changeSet.lockfileNotice && (
                                <div className="lockfile-notice-card">
                                  <span className="lfn-icon">⚠️</span>
                                  <div className="lfn-body">
                                    <strong>Lockfile Consistency Notice:</strong>{' '}
                                    {changeSet.lockfileNotice}
                                    <div className="lfn-sub">
                                      Modernization Engine modifies manifest declarations only and
                                      strictly avoids running arbitrary terminal commands or
                                      automatic package installations.
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* Stale-File Conflict Alert */}
                              {applyResult?.staleConflicts &&
                                applyResult.staleConflicts.length > 0 && (
                                  <div className="alert-box alert-error">
                                    <span className="alert-icon">⛔</span>
                                    <div className="alert-body">
                                      <strong>
                                        Stale-File Conflict Detected (Application Aborted):
                                      </strong>
                                      <p className="conflict-desc">
                                        One or more target files were modified externally after this
                                        proposal was generated. To protect your work from being
                                        clobbered, the transaction was safely aborted.
                                      </p>
                                      <ul className="conflict-list font-mono text-small">
                                        {applyResult.staleConflicts.map((c) => (
                                          <li key={c.filePath}>
                                            {c.filePath} (expected: {c.expectedHash.slice(0, 10)}
                                            ..., actual: {c.currentHash.slice(0, 10)}...)
                                          </li>
                                        ))}
                                      </ul>
                                      <button
                                        className="btn-secondary btn-small mt-2"
                                        onClick={() => handleGenerateChangeProposal()}
                                      >
                                        🔄 Regenerate Proposal with Latest File State
                                      </button>
                                    </div>
                                  </div>
                                )}

                              {/* Operations List & Exact Diff Viewer */}
                              {changeSet.changes.length > 0 && (
                                <div className="proposed-changes-section">
                                  <div className="changes-section-title">
                                    Proposed Operations ({changeSet.changes.length})
                                  </div>

                                  <div className="changes-list">
                                    {changeSet.changes.map((change) => (
                                      <div key={change.id} className="change-operation-card">
                                        <div
                                          className="change-op-header"
                                          onClick={() =>
                                            setExpandedDiffId(
                                              expandedDiffId === change.id ? null : change.id
                                            )
                                          }
                                        >
                                          <div className="change-op-title-row">
                                            <span className="change-op-type-tag">
                                              {change.operation.replace(/_/g, ' ')}
                                            </span>
                                            <span className="change-op-file font-mono">
                                              {change.filePath}
                                            </span>
                                            <span className={`risk-pill risk-${change.risk}`}>
                                              {change.risk} RISK
                                            </span>
                                          </div>
                                          <div className="change-op-toggle">
                                            {expandedDiffId === change.id
                                              ? '▼ Hide Diff'
                                              : '▶ View Exact Diff'}
                                          </div>
                                        </div>

                                        <div className="change-op-desc">
                                          {change.description} —{' '}
                                          <span className="text-dim">{change.reason}</span>
                                        </div>

                                        <div className="change-hash-row font-mono text-small">
                                          <span className="hash-label">Original SHA-256:</span>
                                          <span className="hash-val">
                                            {change.originalContentHash.slice(0, 16)}...
                                          </span>
                                          <span className="hash-arrow">➔</span>
                                          <span className="hash-label">Resulting SHA-256:</span>
                                          <span className="hash-val">
                                            {change.resultingContentHash.slice(0, 16)}...
                                          </span>
                                        </div>

                                        {expandedDiffId === change.id && change.diff && (
                                          <div className="diff-container">
                                            <div className="diff-header font-mono">
                                              <span>{change.filePath}</span>
                                              <span className="text-dim">Unified Diff</span>
                                            </div>
                                            <pre className="diff-pre font-mono">
                                              {change.diff.split('\n').map((line, idx) => {
                                                let lineClass = 'diff-line'
                                                if (
                                                  line.startsWith('+') &&
                                                  !line.startsWith('+++')
                                                ) {
                                                  lineClass += ' diff-line-add'
                                                } else if (
                                                  line.startsWith('-') &&
                                                  !line.startsWith('---')
                                                ) {
                                                  lineClass += ' diff-line-del'
                                                } else if (line.startsWith('@@')) {
                                                  lineClass += ' diff-line-hunk'
                                                }
                                                return (
                                                  <div key={idx} className={lineClass}>
                                                    {line}
                                                  </div>
                                                )
                                              })}
                                            </pre>
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Human Approval Bar (when review_required) */}
                              {changeSet.status === 'review_required' &&
                                changeSet.supportStatus === 'supported' && (
                                  <div className="human-approval-card">
                                    <div className="approval-warning-text">
                                      <strong>Explicit Human Approval Required:</strong> Applying
                                      this proposal will atomically modify{' '}
                                      <code>{changeSet.summary.totalFiles}</code> file(s). An
                                      immutable recovery record will be persisted in your
                                      application data directory.
                                    </div>
                                    <div className="approval-actions-row">
                                      <button
                                        className="btn-success"
                                        disabled={isApplyingChanges}
                                        onClick={handleApplyChangeSet}
                                      >
                                        {isApplyingChanges ? (
                                          <>
                                            <span className="btn-spinner" /> Applying Approved
                                            Changes...
                                          </>
                                        ) : (
                                          '✓ Approve & Apply Changes'
                                        )}
                                      </button>
                                      <button
                                        className="btn-secondary"
                                        disabled={isApplyingChanges}
                                        onClick={handleRejectProposal}
                                      >
                                        ✕ Reject Proposal
                                      </button>
                                    </div>
                                  </div>
                                )}

                              {/* Rejected State */}
                              {changeSet.status === 'rejected' && (
                                <div className="alert-box alert-secondary">
                                  <span className="alert-icon">✕</span>
                                  <div className="alert-body">
                                    <strong>Proposal Rejected:</strong> Changes were discarded by
                                    the user. No project files were modified.
                                  </div>
                                </div>
                              )}

                              {/* Successfully Applied State */}
                              {changeSet.status === 'applied' && applyResult && (
                                <div className="apply-success-card">
                                  <div className="asc-header">
                                    <span className="asc-icon">✅</span>
                                    <div>
                                      <h6 className="asc-title">
                                        Modernization Changes Applied Successfully
                                      </h6>
                                      <div className="asc-sub">
                                        Candidate state created. Pre-modernization recovery record
                                        saved outside the project repository.
                                      </div>
                                    </div>
                                  </div>

                                  <div className="asc-details font-mono text-small">
                                    <div>
                                      Modified files: {applyResult.modifiedFiles.join(', ')}
                                    </div>
                                    <div>
                                      Candidate Status:{' '}
                                      <strong>{applyResult.candidateStatus}</strong>
                                    </div>
                                    <div>Recovery Record: {applyResult.recoveryRecordId}</div>
                                  </div>

                                  <div className="asc-guidance-box">
                                    <strong>Next Step Guidance:</strong> {applyResult.guidance}
                                  </div>

                                  <div className="asc-sync-row text-small">
                                    <span>Dependency State:</span>
                                    <span
                                      className={`sync-status-badge badge-${dependencySyncState?.status || 'unknown'}`}
                                    >
                                      {(dependencySyncState?.status || 'UNKNOWN')
                                        .replace('_', ' ')
                                        .toUpperCase()}
                                    </span>
                                    {candidateContext && (
                                      <>
                                        <span style={{ marginLeft: 8 }}>Outcome:</span>
                                        <span
                                          className={`cob-badge outcome-${candidateContext.outcome}`}
                                        >
                                          {candidateContext.outcome
                                            .replace(/_/g, ' ')
                                            .toUpperCase()}
                                        </span>
                                      </>
                                    )}
                                  </div>

                                  <div className="asc-actions-row">
                                    <button
                                      className="btn-primary"
                                      onClick={() => setActiveTab('verification')}
                                    >
                                      🛡️ View Candidate Verification & Evidence ➔
                                    </button>
                                    <button
                                      className="btn-secondary"
                                      onClick={() => {
                                        setActiveTab('audit')
                                        loadHistoricalRuns()
                                      }}
                                    >
                                      📜 View Audit & Full Evidence Report
                                    </button>
                                    <button
                                      className="btn-danger-outline"
                                      disabled={isRollingBack}
                                      onClick={handleRollbackChangeSet}
                                    >
                                      {isRollingBack ? (
                                        <>
                                          <span className="btn-spinner" /> Rolling Back...
                                        </>
                                      ) : (
                                        '↺ Safe Rollback Changes'
                                      )}
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Rolled Back State */}
                              {changeSet.status === 'rolled_back' && rollbackResult && (
                                <div className="alert-box alert-success">
                                  <span className="alert-icon">↺</span>
                                  <div className="alert-body">
                                    <strong>Rollback Completed:</strong> Project files have been
                                    faithfully restored to their exact pre-modernization state using
                                    the recovery record.
                                    <div className="font-mono text-small mt-1">
                                      Restored files: {rollbackResult.restoredFiles.join(', ')}
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* TAB 6: Modernization Evidence & Audit Trail */}
                {activeTab === 'audit' && (
                  <div className="tab-pane audit-pane">
                    <div className="audit-header-box">
                      <div>
                        <h4 className="ahb-title">Modernization Audit Trail & Evidence</h4>
                        <p className="ahb-desc">
                          Persistent, immutable audit records linking targets, impact, changesets,
                          approvals, applications, dependency states, baselines, verification, and
                          final decisions.
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          className="btn-secondary"
                          onClick={loadHistoricalRuns}
                          disabled={isLoadingHistoricalRun}
                        >
                          🔄 Refresh Runs
                        </button>
                        {selectedRun && (
                          <button
                            className="btn-primary"
                            onClick={() => handleOpenReportModal(selectedRun.runId, 'markdown')}
                            disabled={isExportingReport}
                          >
                            📄 Export Evidence Report
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="audit-layout">
                      {/* Left Sidebar: Runs List */}
                      <div className="audit-sidebar">
                        <div className="audit-sidebar-title">
                          Recorded Runs ({historicalRuns.length})
                        </div>
                        {historicalRuns.length === 0 ? (
                          <div className="empty-sub">
                            No modernization runs recorded for this project yet. Start a
                            modernization run in the Modernization Plan tab.
                          </div>
                        ) : (
                          historicalRuns.map((runSummary) => (
                            <button
                              key={runSummary.runId}
                              className={`audit-run-card ${selectedRun?.runId === runSummary.runId ? 'active' : ''}`}
                              onClick={() => handleSelectHistoricalRun(runSummary.runId)}
                            >
                              <div className="arc-top">
                                <span className="arc-target">{runSummary.targetTitle}</span>
                                <span className={`arc-status status-${runSummary.lifecycleStatus}`}>
                                  {runSummary.lifecycleStatus.replace('_', ' ')}
                                </span>
                              </div>
                              <div className="arc-date">
                                {new Date(runSummary.createdAt).toLocaleString()}
                              </div>
                              <div className="arc-id">{runSummary.runId}</div>
                              {runSummary.outcome && (
                                <div
                                  className={`cob-badge outcome-${runSummary.outcome}`}
                                  style={{ alignSelf: 'flex-start', marginTop: 4 }}
                                >
                                  {runSummary.outcome.replace(/_/g, ' ').toUpperCase()}
                                </div>
                              )}
                            </button>
                          ))
                        )}
                      </div>

                      {/* Right Main Area: Run Inspection */}
                      <div className="audit-main">
                        {isLoadingHistoricalRun ? (
                          <div className="audit-run-details-card">
                            <div className="loading-state">
                              <span className="btn-spinner" /> Loading historical evidence...
                            </div>
                          </div>
                        ) : !selectedRun ? (
                          <div className="audit-run-details-card">
                            <div className="empty-sub">
                              Select a modernization run from the sidebar to inspect its full
                              evidence chain.
                            </div>
                          </div>
                        ) : (
                          <div className="audit-run-details-card">
                            {/* Run Header */}
                            <div className="ard-header">
                              <div className="ard-title-group">
                                <span className="modal-badge-blue">MODERNIZATION RUN RECORD</span>
                                <h3 className="ard-title">
                                  {selectedRun.target.title} ({selectedRun.target.targetVersion})
                                </h3>
                                <div className="ard-meta-row">
                                  <span>
                                    <strong>Run ID:</strong> <code>{selectedRun.runId}</code>
                                  </span>
                                  <span>
                                    <strong>Project:</strong> {selectedRun.projectName}
                                  </span>
                                  <span>
                                    <strong>Created:</strong>{' '}
                                    {new Date(selectedRun.createdAt).toLocaleString()}
                                  </span>
                                </div>
                              </div>
                              <div className="ard-actions">
                                <span
                                  className={`arc-status status-${selectedRun.lifecycleStatus}`}
                                  style={{ fontSize: 12, padding: '4px 10px' }}
                                >
                                  {selectedRun.lifecycleStatus.replace('_', ' ').toUpperCase()}
                                </span>
                              </div>
                            </div>

                            <div
                              style={{
                                marginTop: '0.75rem',
                                marginBottom: '0.75rem',
                                display: 'flex',
                                gap: '0.5rem'
                              }}
                            >
                              <button
                                className="btn-ai-action"
                                disabled={isLoadingAI}
                                onClick={() =>
                                  handleRequestAIAssistance({
                                    contextType: 'audit_run_summary',
                                    runId: selectedRun.runId
                                  })
                                }
                              >
                                ✨ Summarize Run with AI
                              </button>
                            </div>
                            {activeAIContextType === 'audit_run_summary' &&
                              activeAIRunId === selectedRun.runId &&
                              renderAIPanel(
                                'audit_run_summary',
                                undefined,
                                undefined,
                                selectedRun.runId
                              )}

                            {/* Cryptographic Integrity Status */}
                            {selectedRun.integrity && (
                              <div className={`integrity-banner ${selectedRun.integrity.status}`}>
                                {selectedRun.integrity.status === 'valid' ? (
                                  <>
                                    <span>🛡️</span>
                                    <span>
                                      <strong>Integrity Verified:</strong> Content checksum matches
                                      recorded signature (
                                      <code>{selectedRun.integrity.hash.slice(0, 16)}...</code>).
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span>⚠️</span>
                                    <span>
                                      <strong>Integrity Notice:</strong>{' '}
                                      {selectedRun.integrity.warnings.join(' ')}
                                    </span>
                                  </>
                                )}
                              </div>
                            )}

                            {/* Divergence Notice */}
                            {selectedRun.applicationState.divergedFromDisk && (
                              <div className="divergence-banner">
                                <strong>⚠️ Historical Notice:</strong> The project filesystem on
                                disk has diverged since this run completed. This report presents
                                historical evidence observed during execution without modifying your
                                files.
                              </div>
                            )}

                            {/* 10-Stage Evidence Chain Timeline */}
                            <div className="evidence-chain-timeline">
                              {[
                                { key: 'target', label: '1. Target' },
                                { key: 'impact', label: '2. Impact' },
                                { key: 'changeset', label: '3. ChangeSet' },
                                { key: 'approved', label: '4. Approved' },
                                { key: 'applied', label: '5. Applied' },
                                { key: 'depsync', label: '6. Dep Sync' },
                                { key: 'baseline', label: '7. Baseline' },
                                { key: 'verified', label: '8. Verified' },
                                { key: 'comparison', label: '9. Compared' },
                                { key: 'outcome', label: '10. Outcome' }
                              ].map((step, idx, arr) => {
                                const isCompleted =
                                  (step.key === 'target' && Boolean(selectedRun.target)) ||
                                  (step.key === 'impact' && Boolean(selectedRun.impactAnalysis)) ||
                                  (step.key === 'changeset' && Boolean(selectedRun.changeSet)) ||
                                  (step.key === 'approved' && selectedRun.approvalState.approved) ||
                                  (step.key === 'applied' &&
                                    selectedRun.applicationState.applied) ||
                                  (step.key === 'depsync' &&
                                    Boolean(selectedRun.dependencySyncState)) ||
                                  (step.key === 'baseline' &&
                                    selectedRun.baselineReferences.length > 0) ||
                                  (step.key === 'verified' &&
                                    Boolean(selectedRun.candidateVerification)) ||
                                  (step.key === 'comparison' &&
                                    Boolean(selectedRun.comparisonResult)) ||
                                  (step.key === 'outcome' && Boolean(selectedRun.finalOutcome))

                                return (
                                  <div
                                    key={step.key}
                                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                                  >
                                    <div className={`ect-node ${isCompleted ? 'completed' : ''}`}>
                                      {isCompleted ? '✓ ' : ''}
                                      {step.label}
                                    </div>
                                    {idx < arr.length - 1 && <span className="ect-arrow">→</span>}
                                  </div>
                                )
                              })}
                            </div>

                            {/* Subsections */}
                            <div className="ard-subsections">
                              {/* 1. Final Outcome & Engine Conclusion */}
                              <div className="ard-section-box">
                                <h5 className="asb-title">Final Decision & Conclusion</h5>
                                {selectedRun.finalOutcome ? (
                                  <div
                                    className={`candidate-outcome-banner outcome-${selectedRun.finalOutcome.outcome}`}
                                  >
                                    <div className="cob-top">
                                      <span className="cob-icon">
                                        {selectedRun.finalOutcome.outcome ===
                                        'no_regression_detected'
                                          ? '🛡️'
                                          : selectedRun.finalOutcome.outcome === 'rolled_back'
                                            ? '↺'
                                            : '⚠️'}
                                      </span>
                                      <div className="cob-title">
                                        {selectedRun.finalOutcome.outcome
                                          .replace(/_/g, ' ')
                                          .toUpperCase()}
                                      </div>
                                    </div>
                                    <div className="cob-reason">
                                      {selectedRun.finalOutcome.reason}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="empty-sub">
                                    Modernization run is currently at lifecycle stage:{' '}
                                    <strong>{selectedRun.lifecycleStatus}</strong>.
                                  </div>
                                )}
                              </div>

                              {/* 2. What Changed (ChangeSet & Application) */}
                              {selectedRun.changeSet && (
                                <div className="ard-section-box">
                                  <h5 className="asb-title">What Changed (ChangeSet Details)</h5>
                                  <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                    ChangeSet ID: <code>{selectedRun.changeSet.id}</code> •
                                    Approved: {selectedRun.approvalState.approved ? 'Yes' : 'No'} •
                                    Applied: {selectedRun.applicationState.applied ? 'Yes' : 'No'}
                                    {selectedRun.applicationState.recoveryId && (
                                      <span>
                                        {' '}
                                        • Recovery Record:{' '}
                                        <code>{selectedRun.applicationState.recoveryId}</code>
                                      </span>
                                    )}
                                  </div>

                                  <table className="events-table" style={{ marginTop: 8 }}>
                                    <thead>
                                      <tr>
                                        <th>File</th>
                                        <th>Operation</th>
                                        <th>Pre-Change SHA-256</th>
                                        <th>Post-Change SHA-256</th>
                                        <th>Risk</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {selectedRun.changeSet.changes.map((ch) => (
                                        <tr key={ch.id}>
                                          <td>
                                            <code>{ch.filePath}</code>
                                          </td>
                                          <td>{ch.operation}</td>
                                          <td>
                                            <code>{ch.originalContentHash.slice(0, 12)}...</code>
                                          </td>
                                          <td>
                                            <code>{ch.resultingContentHash.slice(0, 12)}...</code>
                                          </td>
                                          <td>
                                            <span
                                              className={`risk-badge risk-${ch.risk.toLowerCase()}`}
                                            >
                                              {ch.risk}
                                            </span>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>

                                  {selectedRun.rollbackInfo && (
                                    <div
                                      className="alert-box alert-success"
                                      style={{ marginTop: 10 }}
                                    >
                                      <span className="alert-icon">↺</span>
                                      <div className="alert-body">
                                        <strong>Rollback Record:</strong> Restored{' '}
                                        {selectedRun.rollbackInfo.restoredFiles.join(', ')} at{' '}
                                        {new Date(
                                          selectedRun.rollbackInfo.rolledBackAt
                                        ).toLocaleTimeString()}
                                        .
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* 3. Dependency Synchronization State */}
                              {selectedRun.dependencySyncState && (
                                <div className="ard-section-box">
                                  <h5 className="asb-title">Dependency Synchronization State</h5>
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 10,
                                      fontSize: 13
                                    }}
                                  >
                                    <span>
                                      Package Manager:{' '}
                                      <strong>
                                        {selectedRun.dependencySyncState.packageManager}
                                      </strong>
                                    </span>
                                    <span
                                      className={`sync-status-badge badge-${selectedRun.dependencySyncState.status}`}
                                    >
                                      {selectedRun.dependencySyncState.status
                                        .replace('_', ' ')
                                        .toUpperCase()}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                    {selectedRun.dependencySyncState.details}
                                  </div>
                                </div>
                              )}

                              {/* 4. Verification Checks & Comparisons */}
                              {selectedRun.candidateVerification && (
                                <div className="ard-section-box">
                                  <h5 className="asb-title">Verification Checks Executed</h5>
                                  <table className="events-table">
                                    <thead>
                                      <tr>
                                        <th>Check</th>
                                        <th>Baseline Status</th>
                                        <th>Candidate Status</th>
                                        <th>Exit Code Diff</th>
                                        <th>Outcome</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {selectedRun.candidateVerification.checksExecuted.map(
                                        (ce) => (
                                          <tr key={ce.check.id}>
                                            <td>
                                              <strong>{ce.check.name}</strong>
                                            </td>
                                            <td>
                                              {ce.baseline
                                                ? ce.baseline.status.toUpperCase()
                                                : 'NONE'}
                                            </td>
                                            <td>
                                              {ce.candidateRun
                                                ? ce.candidateRun.status.toUpperCase()
                                                : 'NONE'}
                                            </td>
                                            <td>
                                              {ce.comparison
                                                ? `B:${ce.comparison.exitCodeDiff.baseline ?? 'none'} → C:${ce.comparison.exitCodeDiff.candidate ?? 'none'}`
                                                : 'N/A'}
                                            </td>
                                            <td>
                                              <span className={`comp-status comp-${ce.outcome}`}>
                                                {ce.outcome.replace('_', ' ').toUpperCase()}
                                              </span>
                                            </td>
                                          </tr>
                                        )
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              )}

                              {/* 5. Immutable Event Log */}
                              <div className="ard-section-box">
                                <h5 className="asb-title">
                                  Immutable Lifecycle Event Log ({selectedRun.events.length})
                                </h5>
                                <table className="events-table">
                                  <thead>
                                    <tr>
                                      <th>Timestamp</th>
                                      <th>Stage</th>
                                      <th>Event Type</th>
                                      <th>Source</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {selectedRun.events.map((evt) => (
                                      <tr key={evt.id}>
                                        <td style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                                          {new Date(evt.timestamp).toLocaleTimeString()}
                                        </td>
                                        <td>{evt.stage}</td>
                                        <td>
                                          <span className="event-type-badge">{evt.type}</span>
                                        </td>
                                        <td style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                                          {evt.source}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>

                              {/* 6. Explicit Limitations */}
                              {selectedRun.limitations.length > 0 && (
                                <div className="ard-section-box">
                                  <h5 className="asb-title">Explicit Technical Limitations</h5>
                                  <ul
                                    style={{
                                      margin: 0,
                                      paddingLeft: 20,
                                      fontSize: 12,
                                      color: 'var(--text-muted)'
                                    }}
                                  >
                                    {selectedRun.limitations.map((lim, idx) => (
                                      <li key={idx} style={{ marginBottom: 4 }}>
                                        {lim}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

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

      {/* Safety Review & Approval Modal */}
      {showApprovalModal &&
        (() => {
          const checkToApprove = verificationChecks.find((c) => c.id === selectedCheckId)
          const baselinesForCheck = (verificationHistory?.baselines || []).filter(
            (b) => b.checkId === selectedCheckId
          )
          const hasExistingBaseline = baselinesForCheck.length > 0

          return (
            <div className="modal-backdrop">
              <div className="approval-modal">
                <div className="modal-header">
                  <div className="modal-title-group">
                    <span className="modal-badge-amber">SECURITY & EXPLICIT APPROVAL</span>
                    <h3 className="modal-title">
                      Approve Check Execution: {checkToApprove?.name || selectedCheckId}
                    </h3>
                  </div>
                  <button
                    className="modal-close-btn"
                    onClick={() => {
                      if (!isRunningVerification) setShowApprovalModal(false)
                    }}
                    disabled={isRunningVerification}
                  >
                    ✕
                  </button>
                </div>

                <div className="modal-body">
                  <p className="modal-intro">
                    Modernization Engine requires explicit user consent before executing any child
                    process. Review the execution definition below:
                  </p>

                  <div className="approval-spec-card">
                    <div className="aspec-row">
                      <span className="aspec-label">Target Check:</span>
                      <span className="aspec-val font-bold">{checkToApprove?.name}</span>
                    </div>
                    <div className="aspec-row">
                      <span className="aspec-label">Target Executable:</span>
                      <code className="aspec-code">{checkToApprove?.executable}</code>
                    </div>
                    <div className="aspec-row">
                      <span className="aspec-label">Arguments Array:</span>
                      <code className="aspec-code">
                        [{checkToApprove?.args.map((a) => `"${a}"`).join(', ')}]
                      </code>
                    </div>
                    <div className="aspec-row">
                      <span className="aspec-label">Full Command:</span>
                      <code className="aspec-code">{checkToApprove?.commandDisplay}</code>
                    </div>
                    <div className="aspec-row">
                      <span className="aspec-label">Working Directory:</span>
                      <span className="aspec-val font-mono">{project?.path}</span>
                    </div>
                    <div className="aspec-row">
                      <span className="aspec-label">Timeout Limit:</span>
                      <span className="aspec-val">
                        {(checkToApprove?.timeoutMs || 30000) / 1000} seconds
                      </span>
                    </div>
                    <div className="aspec-row">
                      <span className="aspec-label">Safety Disclosure:</span>
                      <span className="aspec-val text-muted">{checkToApprove?.safetyNotes}</span>
                    </div>
                  </div>

                  <div className="security-notice-box">
                    <div className="sec-notice-icon">⚠️</div>
                    <div className="sec-notice-text">
                      <strong>Process Safety & Sandbox Limitation:</strong>
                      <br />
                      Child processes are spawned with <code>shell: false</code>, argument arrays,
                      and an allowlist of approved binaries. Arbitrary shell concatenation is
                      blocked. However, OS-level containerization is not yet active in this
                      milestone. Repository code will run with local user permissions on your host
                      machine.
                    </div>
                  </div>

                  {verificationError && (
                    <div className="modal-error-banner">
                      <span className="modal-error-icon">✕</span>
                      <span>{verificationError}</span>
                    </div>
                  )}

                  <label className="approval-checkbox-label">
                    <input
                      type="checkbox"
                      className="approval-checkbox"
                      checked={approvalAcknowledged}
                      onChange={(e) => setApprovalAcknowledged(e.target.checked)}
                      disabled={isRunningVerification}
                    />
                    <span>
                      I have reviewed the command and explicitly approve running this verification
                      check on my machine.
                    </span>
                  </label>
                </div>

                <div className="modal-footer">
                  <button
                    className="btn-secondary"
                    onClick={() => setShowApprovalModal(false)}
                    disabled={isRunningVerification}
                  >
                    Cancel
                  </button>
                  <button
                    className="btn-primary"
                    disabled={!approvalAcknowledged || isRunningVerification}
                    onClick={() => handleExecuteVerification('baseline')}
                  >
                    {isRunningVerification ? 'Executing...' : 'Capture Baseline'}
                  </button>
                  {hasExistingBaseline && (
                    <button
                      className="btn-accent"
                      disabled={!approvalAcknowledged || isRunningVerification}
                      onClick={() => handleExecuteVerification('candidate')}
                    >
                      {isRunningVerification ? 'Executing...' : 'Run Candidate Verification'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )
        })()}

      {/* Milestone 7: Evidence Report Modal */}
      {showReportModal && reportExport && (
        <div className="modal-backdrop">
          <div className="report-export-modal">
            <div className="rem-header">
              <div className="modal-title-group">
                <span className="modal-badge-blue">MODERNIZATION EVIDENCE REPORT</span>
                <h3 className="modal-title" style={{ fontSize: 16 }}>
                  Run ID: {reportExport.runId}
                </h3>
              </div>
              <button className="modal-close-btn" onClick={() => setShowReportModal(false)}>
                ✕
              </button>
            </div>

            <div className="rem-tabs">
              <button
                className={`rem-tab-btn ${reportFormat === 'markdown' ? 'active' : ''}`}
                onClick={() => {
                  if (reportExport.runId) handleOpenReportModal(reportExport.runId, 'markdown')
                }}
              >
                Markdown Document (.md)
              </button>
              <button
                className={`rem-tab-btn ${reportFormat === 'json' ? 'active' : ''}`}
                onClick={() => {
                  if (reportExport.runId) handleOpenReportModal(reportExport.runId, 'json')
                }}
              >
                Raw Audit Record (.json)
              </button>
            </div>

            <div className="rem-body">
              <pre className="rem-pre">{reportExport.content}</pre>
            </div>

            <div className="rem-footer">
              <span className="output-hash-label">
                Format: <code>{reportExport.format.toUpperCase()}</code> • Generated:{' '}
                {new Date(reportExport.timestamp).toLocaleTimeString()}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-primary" onClick={handleCopyReport}>
                  {reportCopied ? '✓ Copied to Clipboard!' : '📋 Copy Report'}
                </button>
                <button className="btn-secondary" onClick={() => setShowReportModal(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Output Inspection Modal */}
      {viewingOutputRecord && (
        <div className="modal-backdrop">
          <div className="output-modal">
            <div className="modal-header">
              <div className="modal-title-group">
                <span className="modal-badge-blue">PROCESS OUTPUT INSPECTOR</span>
                <h3 className="modal-title">
                  {viewingOutputRecord.checkName} ({viewingOutputRecord.commandDisplay})
                </h3>
                <span className="modal-subtitle">
                  Exit Code: {viewingOutputRecord.exitCode ?? 'none'} • Duration:{' '}
                  {viewingOutputRecord.durationMs}ms • Status:{' '}
                  {viewingOutputRecord.status.toUpperCase()}
                </span>
              </div>
              <button className="modal-close-btn" onClick={() => setViewingOutputRecord(null)}>
                ✕
              </button>
            </div>

            <div className="output-modal-tabs">
              <button
                className={`output-tab-btn ${outputTab === 'stdout' ? 'active' : ''}`}
                onClick={() => setOutputTab('stdout')}
              >
                Standard Output (stdout) ({viewingOutputRecord.stdout.length} bytes)
              </button>
              <button
                className={`output-tab-btn ${outputTab === 'stderr' ? 'active' : ''}`}
                onClick={() => setOutputTab('stderr')}
              >
                Standard Error (stderr) ({viewingOutputRecord.stderr.length} bytes)
              </button>
            </div>

            <div className="output-modal-body">
              <pre className="raw-output-pre">
                {outputTab === 'stdout'
                  ? viewingOutputRecord.stdout || '(no stdout output produced)'
                  : viewingOutputRecord.stderr || '(no stderr output produced)'}
              </pre>
            </div>

            <div className="modal-footer">
              <span className="output-hash-label">
                SHA-256 Fingerprint: <code>{viewingOutputRecord.outputHash}</code>
              </span>
              <button className="btn-secondary" onClick={() => setViewingOutputRecord(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="app-footer">
        <span>Desktop Host: Modernization Engine • Local & Read-Only Analysis</span>
      </footer>
    </div>
  )
}

export default App
