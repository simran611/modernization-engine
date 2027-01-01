import type {
  AIContext,
  AIRecommendation,
  AIClaim,
  AIAssistanceStatus
} from '../../preload/index.d'
import { validateAIRecommendation } from './aiValidator.ts'

export interface AIProvider {
  name: string
  model: string
  isDeterministicMock: boolean
  generateRecommendation(context: AIContext): Promise<AIRecommendation>
}

/**
 * Deterministic evidence-grounded AI Provider.
 * Generates verified, reproducible explanations directly grounded in engine evidence.
 */
export class DeterministicMockAIProvider implements AIProvider {
  name = 'DeterministicEvidenceAssistant'
  model = 'deterministic-rules-engine-v1'
  isDeterministicMock = true

  async generateRecommendation(context: AIContext): Promise<AIRecommendation> {
    const timestamp = new Date().toISOString()
    const id = `ai_rec_${Date.now()}`

    switch (context.contextType) {
      case 'target_impact':
        return this.explainTargetImpact(context, id, timestamp)
      case 'target_prioritization':
        return this.prioritizeTargets(context, id, timestamp)
      case 'compatibility_finding':
        return this.explainCompatibilityFinding(context, id, timestamp)
      case 'verification_outcome':
        return this.explainVerificationOutcome(context, id, timestamp)
      case 'audit_run_summary':
        return this.summarizeAuditRun(context, id, timestamp)
      default:
        return this.generateDefaultExplanation(context, id, timestamp)
    }
  }

  private explainTargetImpact(context: AIContext, id: string, timestamp: string): AIRecommendation {
    const target = context.target
    const impactSummary = context.evidenceItems.find(
      (e) => e.category === 'impact' && e.id.startsWith('IMPACT-SUMMARY')
    )
    const impactItems = context.evidenceItems.filter(
      (e) => e.category === 'impact' && e.id.startsWith('IMPACT-ITEM')
    )
    const claims: AIClaim[] = []
    const evidenceIds: string[] = []

    if (impactSummary) {
      evidenceIds.push(impactSummary.id)
      claims.push({
        text: `Target ${target?.title || 'modernization'} has a scoped blast radius: ${impactSummary.description}`,
        evidenceIds: [impactSummary.id],
        supported: true
      })
    }

    if (impactItems.length > 0) {
      const topItems = impactItems.slice(0, 3)
      for (const item of topItems) {
        evidenceIds.push(item.id)
        claims.push({
          text: `Observable impact on ${item.source} (${item.title}): ${item.description}`,
          evidenceIds: [item.id],
          supported: true
        })
      }
    }

    const highSeverityCount = impactItems.filter(
      (i) => i.severity === 'high' || i.severity === 'error'
    ).length
    const title = `Impact Analysis Explanation: ${target?.title || 'Modernization Target'}`
    const summary = impactSummary
      ? `Analysis confirms direct impact on ${impactSummary.description} High-severity surfaces identified: ${highSeverityCount}.`
      : 'Target impact has been analyzed against project dependencies.'

    const recommendation =
      highSeverityCount > 0
        ? 'High impact surfaces detected. Review proposed ChangeSet diffs carefully and ensure behavioral baselines are captured before applying changes.'
        : 'Moderate or isolated impact. Proceed with human review of the generated ChangeSet.'

    return {
      id,
      type: 'explanation',
      title,
      summary,
      claims,
      recommendation,
      confidence: impactItems.length > 0 ? 'high' : 'medium',
      evidenceIds,
      limitations: [
        'Impact evaluation is bounded by AST-parsed local imports and declared dependencies.'
      ],
      generatedAt: timestamp,
      provider: this.name,
      model: this.model,
      validation: {
        valid: true,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer: 'Advisory explanation grounded in deterministic impact analysis.'
      }
    }
  }

  private prioritizeTargets(context: AIContext, id: string, timestamp: string): AIRecommendation {
    const targetItems = context.evidenceItems.filter((e) => e.id.startsWith('TARGET-'))
    const claims: AIClaim[] = []
    const evidenceIds: string[] = []

    for (const tgtItem of targetItems) {
      evidenceIds.push(tgtItem.id)
      claims.push({
        text: `Available modernization candidate: ${tgtItem.title} - ${tgtItem.description}`,
        evidenceIds: [tgtItem.id],
        supported: true
      })
    }

    const title = 'Modernization Target Prioritization'
    const summary =
      targetItems.length > 0
        ? `Evaluated ${targetItems.length} candidate target(s) based on dependency classification, potential blast radius, and verification availability.`
        : 'Insufficient modernization targets detected to establish prioritization.'

    const recommendation =
      targetItems.length > 0
        ? `Begin with '${targetItems[0].title}' to establish baseline verification and isolate dependency upgrades before runtime or breaking migrations.`
        : 'Scan the repository to discover eligible modernization targets.'

    return {
      id,
      type: 'prioritization',
      title,
      summary,
      claims,
      recommendation,
      confidence: targetItems.length > 0 ? 'high' : 'low',
      evidenceIds,
      limitations: [
        'Prioritization rankings are advisory and reflect detected manifest declarations and compatibility findings.'
      ],
      generatedAt: timestamp,
      provider: this.name,
      model: this.model,
      validation: {
        valid: true,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer: 'Advisory prioritization based on engine evidence.'
      }
    }
  }

  private explainCompatibilityFinding(
    context: AIContext,
    id: string,
    timestamp: string
  ): AIRecommendation {
    const findingItem = context.evidenceItems.find((e) => e.category === 'finding')
    const claims: AIClaim[] = []
    const evidenceIds: string[] = []

    if (findingItem) {
      evidenceIds.push(findingItem.id)
      claims.push({
        text: `Compatibility rule violation at ${findingItem.source}: ${findingItem.description}`,
        evidenceIds: [findingItem.id],
        supported: true
      })
    }

    const title = findingItem
      ? `Finding Explanation: ${findingItem.title}`
      : 'Compatibility Finding Explanation'
    const summary = findingItem
      ? `Identified ${findingItem.severity?.toUpperCase() || 'COMPATIBILITY'} concern in ${findingItem.source}. ${findingItem.description}`
      : 'No specific compatibility finding was targeted for explanation.'

    const details = findingItem?.details as Record<string, unknown> | undefined
    const suggestedSteps =
      typeof details?.suggestedSteps === 'string' ? details.suggestedSteps : undefined

    return {
      id,
      type: 'explanation',
      title,
      summary,
      claims,
      recommendation:
        suggestedSteps ||
        'Review the compatibility rule remediation steps and update conflicting syntax or versions.',
      confidence: findingItem ? 'high' : 'low',
      evidenceIds,
      limitations: [
        'Finding analysis is derived from AST rule heuristics and manifest engine constraints.'
      ],
      generatedAt: timestamp,
      provider: this.name,
      model: this.model,
      validation: {
        valid: true,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer: 'Advisory explanation grounded in deterministic compatibility findings.'
      }
    }
  }

  private explainVerificationOutcome(
    context: AIContext,
    id: string,
    timestamp: string
  ): AIRecommendation {
    const syncItem = context.evidenceItems.find((e) => e.category === 'sync')
    const outcomeItem = context.evidenceItems.find((e) => e.id.startsWith('VERIFY-OUTCOME-'))
    const checkItems = context.evidenceItems.filter((e) => e.id.startsWith('CHECK-'))
    const claims: AIClaim[] = []
    const evidenceIds: string[] = []

    if (outcomeItem) {
      evidenceIds.push(outcomeItem.id)
      claims.push({
        text: `Candidate verification concluded with outcome '${outcomeItem.title}': ${outcomeItem.description}`,
        evidenceIds: [outcomeItem.id],
        supported: true
      })
    }

    if (syncItem) {
      evidenceIds.push(syncItem.id)
      claims.push({
        text: `Observed dependency synchronization condition: ${syncItem.description}`,
        evidenceIds: [syncItem.id],
        supported: true
      })
    }

    for (const ch of checkItems.slice(0, 3)) {
      evidenceIds.push(ch.id)
      claims.push({
        text: `Check execution evidence (${ch.title}): ${ch.description}`,
        evidenceIds: [ch.id],
        supported: true
      })
    }

    const isNotSync = syncItem && syncItem.id.includes('not_synchronized')
    let summary: string
    let recommendation: string

    if (isNotSync) {
      summary =
        'Candidate verification could not establish behavioral equivalence because the target dependency is not synchronized in node_modules. Passing checks reflect pre-modernization packages, not the candidate target.'
      recommendation =
        'Synchronize dependencies using your package manager before running candidate verification to ensure checks exercise modernized code.'
    } else if (context.deterministicOutcome === 'no_regression_detected') {
      summary =
        'Verification observed zero regressions across all executed test and typecheck suites compared against the immutable baseline.'
      recommendation =
        'No behavioral regression detected against the observed baseline checks. Changes may be maintained or audited.'
    } else if (context.deterministicOutcome === 'regression_detected') {
      summary =
        'One or more verification checks failed or diverged from baseline behavior, indicating an observable behavioral regression.'
      recommendation =
        'Investigate test failures or execute safe rollback using the recorded recovery record.'
    } else {
      summary = `Verification evaluated ${checkItems.length} check(s) with outcome: ${context.deterministicOutcome || 'pending'}.`
      recommendation = 'Review check outputs and output diffs in the verification inspector.'
    }

    return {
      id,
      type: 'verification_explanation',
      title: 'Verification Outcome Explanation',
      summary,
      claims,
      recommendation,
      confidence: outcomeItem ? 'high' : 'medium',
      evidenceIds,
      limitations: [
        'Verification guarantees are strictly bounded by existing project test suites and checks.',
        'Passing checks demonstrate non-regression against observed suites, not universal proof of safety.'
      ],
      generatedAt: timestamp,
      provider: this.name,
      model: this.model,
      validation: {
        valid: true,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer: 'Advisory explanation grounded in deterministic verification outputs.'
      }
    }
  }

  private summarizeAuditRun(context: AIContext, id: string, timestamp: string): AIRecommendation {
    const runItem = context.evidenceItems.find((e) => e.category === 'run')
    const evidenceList = context.evidenceItems.filter((e) => e.category === 'evidence')
    const claims: AIClaim[] = []
    const evidenceIds: string[] = []

    if (runItem) {
      evidenceIds.push(runItem.id)
      claims.push({
        text: `Audit record for run: ${runItem.description}`,
        evidenceIds: [runItem.id],
        supported: true
      })
    }

    for (const ev of evidenceList.slice(0, 3)) {
      evidenceIds.push(ev.id)
      claims.push({
        text: `Cryptographically verified event: ${ev.title} (${ev.description})`,
        evidenceIds: [ev.id],
        supported: true
      })
    }

    const title = `Modernization Run Summary: ${context.runId || 'Historical Run'}`
    const summary = runItem
      ? `Modernization run record preserves complete lifecycle evidence: ${runItem.description}`
      : 'Audit trail preserves deterministic evidence across all workflow stages.'

    return {
      id,
      type: 'summary',
      title,
      summary,
      claims,
      recommendation:
        'Audit records are immutable and reproducible without re-executing project scripts or package managers.',
      confidence: 'high',
      evidenceIds,
      limitations: ['Audit reports describe the observed state at the time of execution.'],
      generatedAt: timestamp,
      provider: this.name,
      model: this.model,
      validation: {
        valid: true,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer: 'Advisory summary of recorded audit events.'
      }
    }
  }

  private generateDefaultExplanation(
    context: AIContext,
    id: string,
    timestamp: string
  ): AIRecommendation {
    const evidenceIds = context.evidenceItems.slice(0, 2).map((e) => e.id)
    const claims = evidenceIds.map((eid) => {
      const item = context.evidenceItems.find((e) => e.id === eid)
      return {
        text: item ? `Grounded observation: ${item.title}` : 'Engine observation',
        evidenceIds: [eid],
        supported: true
      }
    })

    return {
      id,
      type: 'explanation',
      title: 'Evidence-Grounded Explanation',
      summary: `Evaluated ${context.evidenceItems.length} deterministic evidence item(s) for ${context.projectName}.`,
      claims,
      recommendation:
        'Inspect deterministic verification results for empirical non-regression evidence.',
      confidence: 'medium',
      evidenceIds,
      limitations: context.limitations,
      generatedAt: timestamp,
      provider: this.name,
      model: this.model,
      validation: {
        valid: true,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer: 'Advisory explanation.'
      }
    }
  }
}

// Active provider instance (defaults to deterministic mock provider)
let activeProvider: AIProvider = new DeterministicMockAIProvider()

export function setAIProvider(provider: AIProvider): void {
  activeProvider = provider
}

export function getAIProvider(): AIProvider {
  return activeProvider
}

export function resetAIProvider(): void {
  activeProvider = new DeterministicMockAIProvider()
}

/**
 * Returns the current status of the AI Assistance layer.
 */
export function getAIAssistanceStatus(): AIAssistanceStatus {
  return {
    available: true,
    provider: activeProvider.name,
    model: activeProvider.model,
    isDeterministicMock: activeProvider.isDeterministicMock,
    description:
      'Evidence-grounded assistant for explaining, prioritizing, and summarizing modernization decisions.'
  }
}

/**
 * Requests an AI recommendation or explanation with timeout bounds and validation.
 */
export async function executeAIAssistance(
  context: AIContext,
  timeoutMs = 15000
): Promise<AIRecommendation> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`AI Assistance request timed out after ${timeoutMs}ms.`))
    }, timeoutMs)
  })

  try {
    const rawPromise = activeProvider.generateRecommendation(context)
    const rawResult = await Promise.race([rawPromise, timeoutPromise])

    // Validate the result through our evidence-grounding validator
    return validateAIRecommendation(rawResult, context)
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    // Return a safe, well-typed fallback recommendation without breaking the application
    return {
      id: `ai_err_${Date.now()}`,
      type: 'explanation',
      title: 'AI Assistance Unavailable',
      summary: `AI assistance could not be generated: ${errorMessage}. Deterministic modernization analysis and verification remain fully available.`,
      claims: [],
      confidence: 'low',
      evidenceIds: [],
      limitations: [
        'AI reasoning failure does not affect deterministic analysis or verification outcomes.'
      ],
      generatedAt: new Date().toISOString(),
      provider: activeProvider.name,
      model: activeProvider.model,
      validation: {
        valid: false,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer:
          'AI service encountered an issue. Deterministic engine evidence remains authoritative.'
      }
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export function createDefaultAIProvider(): AIProvider {
  return new DeterministicMockAIProvider()
}

export async function executeAIRequestWithTimeout(
  provider: AIProvider,
  context: AIContext,
  timeoutMs = 15000
): Promise<AIRecommendation> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`AI Assistance request timed out after ${timeoutMs}ms.`))
    }, timeoutMs)
  })

  try {
    const rawPromise = provider.generateRecommendation(context)
    const rawResult = await Promise.race([rawPromise, timeoutPromise])
    return validateAIRecommendation(rawResult, context)
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    return {
      id: `ai_err_${Date.now()}`,
      type: 'explanation',
      title: 'AI Assistance Unavailable',
      summary: `AI assistance timed out or failed: ${errorMessage}`,
      claims: [],
      confidence: 'low',
      evidenceIds: [],
      limitations: ['AI assistance request timed out.'],
      generatedAt: new Date().toISOString(),
      provider: 'FallbackAssistant',
      model: 'fallback-v1',
      validation: {
        valid: false,
        unsupportedClaimsCount: 0,
        missingEvidenceIds: [],
        sanitized: true,
        disclaimer: 'Advisory explanation unavailable.'
      }
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
