import type {
  AIContext,
  AIRecommendation,
  AIClaim,
  AIValidationSummary
} from '../../preload/index.d'

const FORBIDDEN_SAFETY_CLAIMS = [
  /guaranteed\s+safe/i,
  /zero\s+risk/i,
  /fully\s+safe/i,
  /universally\s+safe/i,
  /100%\s+safe/i,
  /completely\s+safe/i,
  /proven\s+safe/i,
  /universal\s+equivalence/i
]

/**
 * Validates and grounds an AIRecommendation against the active AIContext.
 * Verifies schema conformance, evidence citations, and safety constraints.
 */
export function validateAIRecommendation(
  raw: Partial<AIRecommendation>,
  context: AIContext
): AIRecommendation {
  const missingEvidenceIds = new Set<string>()
  const validContextEvidenceIds = new Set<string>(context.evidenceItems.map((e) => e.id))

  // 1. Validate basic schema fields
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `ai_rec_${Date.now()}`
  const type = raw.type || 'explanation'
  const title =
    typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim()
      : 'AI Modernization Assistance'
  const summary =
    typeof raw.summary === 'string' && raw.summary.trim()
      ? raw.summary.trim()
      : 'No summary provided.'
  const confidence =
    raw.confidence === 'high' || raw.confidence === 'medium' || raw.confidence === 'low'
      ? raw.confidence
      : 'medium'
  const generatedAt =
    typeof raw.generatedAt === 'string' ? raw.generatedAt : new Date().toISOString()
  const provider = typeof raw.provider === 'string' ? raw.provider : 'DeterministicMockProvider'
  const model = typeof raw.model === 'string' ? raw.model : 'local-deterministic-v1'

  // 2. Validate cited top-level evidence IDs
  const rawEvidenceIds = Array.isArray(raw.evidenceIds) ? raw.evidenceIds : []
  const verifiedEvidenceIds: string[] = []

  for (const eid of rawEvidenceIds) {
    if (typeof eid === 'string') {
      if (validContextEvidenceIds.has(eid)) {
        verifiedEvidenceIds.push(eid)
      } else {
        missingEvidenceIds.add(eid)
      }
    }
  }

  // 3. Validate claims & citation grounding
  const rawClaims: Partial<AIClaim>[] = Array.isArray(raw.claims) ? raw.claims : []
  const validatedClaims: AIClaim[] = []
  let unsupportedCount = 0

  for (const c of rawClaims) {
    const text = typeof c.text === 'string' ? c.text.trim() : ''
    if (!text) continue

    const claimEvidenceIds = Array.isArray(c.evidenceIds) ? c.evidenceIds : []
    const validClaimIds: string[] = []
    let hasMissingId = false

    for (const cid of claimEvidenceIds) {
      if (typeof cid === 'string') {
        if (validContextEvidenceIds.has(cid)) {
          validClaimIds.push(cid)
          if (!verifiedEvidenceIds.includes(cid)) {
            verifiedEvidenceIds.push(cid)
          }
        } else {
          missingEvidenceIds.add(cid)
          hasMissingId = true
        }
      }
    }

    // Check for prohibited universal safety claims
    const violatesSafetyRule = FORBIDDEN_SAFETY_CLAIMS.some((pattern) => pattern.test(text))

    let isSupported = validClaimIds.length > 0 && !hasMissingId && !violatesSafetyRule
    let reason: string | undefined

    if (violatesSafetyRule) {
      isSupported = false
      reason = 'Claim violates engine policy: absolute or universal safety claims are prohibited.'
    } else if (hasMissingId) {
      isSupported = false
      reason = 'Claim references evidence IDs not found in active project context.'
    } else if (validClaimIds.length === 0) {
      isSupported = false
      reason = 'Claim is not cited with any verifiable evidence IDs.'
    }

    if (!isSupported) {
      unsupportedCount++
    }

    validatedClaims.push({
      text,
      evidenceIds: validClaimIds,
      supported: isSupported,
      reason
    })
  }

  // 4. Validate limitations
  const limitations = Array.isArray(raw.limitations) ? [...raw.limitations] : []
  for (const lim of context.limitations) {
    if (!limitations.includes(lim)) {
      limitations.push(lim)
    }
  }

  // Check if recommendation text violates safety rules
  let recommendation = raw.recommendation
  if (recommendation && FORBIDDEN_SAFETY_CLAIMS.some((pattern) => pattern.test(recommendation!))) {
    recommendation =
      'Recommendation adjusted: Proceed with cautious, iterative verification. Passing verification checks establish non-regression against observed tests, not absolute safety.'
  }

  const validationSummary: AIValidationSummary = {
    valid: missingEvidenceIds.size === 0 && unsupportedCount === 0,
    unsupportedClaimsCount: unsupportedCount,
    missingEvidenceIds: Array.from(missingEvidenceIds),
    sanitized: true,
    disclaimer:
      'AI interpretations are advisory only. Deterministic project analysis, verification checks, and human approvals remain authoritative.'
  }

  return {
    id,
    type,
    title,
    summary,
    claims: validatedClaims,
    recommendation,
    confidence,
    evidenceIds: verifiedEvidenceIds,
    limitations,
    generatedAt,
    provider,
    model,
    validation: validationSummary
  }
}

/**
 * Checks a string for prohibited absolute or universal safety claims.
 */
export function detectProhibitedSafetyClaims(text: string): string[] {
  const matches: string[] = []
  for (const pattern of FORBIDDEN_SAFETY_CLAIMS) {
    if (pattern.test(text)) {
      matches.push(pattern.source)
    }
  }
  return matches
}

/**
 * Validates grounding for an array of claims against an AIContext.
 */
export function validateEvidenceGrounding(claims: AIClaim[], context: AIContext): AIClaim[] {
  const rec = validateAIRecommendation({ claims }, context)
  return rec.claims
}
