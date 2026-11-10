import type {
  Baseline,
  CandidateRun,
  ComparisonResult,
  ComparisonStatus,
  OutputMatchStatus
} from '../../preload/index.d'

/**
 * Normalizes command output by removing ANSI color escapes, normalizing linebreaks,
 * and neutralizing variable timestamps, durations, and memory measurements.
 */
export function normalizeOutput(text: string): string {
  if (!text) return ''

  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '')
      // Normalize line endings to LF
      .replace(/\r\n/g, '\n')
      // Normalize variable execution durations (e.g. 12.34ms, 1.42s, 3m)
      .replace(/\b\d+(\.\d+)?\s*(ms|s|seconds?|minutes?|min)\b/gi, '<DURATION>')
      // Normalize ISO-8601 and common timestamps (e.g. 2026-10-27T20:59:15.123Z)
      .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?Z?\b/g, '<TIMESTAMP>')
      // Normalize file paths that include Windows or POSIX root indicators
      .replace(/[A-Z]:\\[^\s:"'\\]+/gi, '<PATH>')
      // Trim trailing whitespace from each line
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n')
      .trim()
  )
}

/**
 * Evaluates whether two output streams match identically, after normalization, or have diverged.
 */
export function evaluateOutputMatch(
  baselineOut: string,
  candidateOut: string,
  baselineErr: string,
  candidateErr: string
): OutputMatchStatus {
  if (baselineOut === candidateOut && baselineErr === candidateErr) {
    return 'exact_match'
  }

  const normBase = `${normalizeOutput(baselineOut)}\n---STDERR---\n${normalizeOutput(baselineErr)}`
  const normCand = `${normalizeOutput(candidateOut)}\n---STDERR---\n${normalizeOutput(candidateErr)}`

  if (normBase === normCand) {
    return 'normalized_match'
  }

  return 'output_changed'
}

/**
 * Deterministically compares a stored baseline with a candidate verification run.
 */
export function compareBaselineAndCandidate(
  baseline: Baseline,
  candidate: CandidateRun
): ComparisonResult {
  const isBaselineZero = baseline.exitCode === 0
  const isCandidateZero = candidate.exitCode === 0
  const exitCodesMatch = baseline.exitCode === candidate.exitCode
  const durationDiffMs = candidate.durationMs - baseline.durationMs

  const outputStatus = evaluateOutputMatch(
    baseline.stdout,
    candidate.stdout,
    baseline.stderr,
    candidate.stderr
  )

  let status: ComparisonStatus
  let suggestedAction: string

  if (baseline.status === 'timeout' || candidate.status === 'timeout') {
    status = 'not_comparable'
    suggestedAction =
      'Execution timed out in one of the runs. Increase timeout or inspect runaway process.'
  } else if (baseline.status === 'error' || candidate.status === 'error') {
    status = 'not_comparable'
    suggestedAction =
      'Process execution failed due to an environment or binary error. Verify binary availability.'
  } else if (isBaselineZero && isCandidateZero) {
    status = 'preserved'
    suggestedAction =
      outputStatus === 'output_changed'
        ? 'Exit code 0 preserved, but stdout/stderr differed. Inspect output diff to verify expected changes.'
        : 'Behavior verified consistent under tested check parameters. Proceed with next verification check.'
  } else if (isBaselineZero && !isCandidateZero) {
    status = 'regression_detected'
    suggestedAction =
      'Verification regression detected! Candidate exited with non-zero code. Inspect stderr and failures before proceeding.'
  } else if (!isBaselineZero && isCandidateZero) {
    status = 'improved'
    suggestedAction =
      'Previously failing baseline check now passes. Confirm the fix was intentional and preserves expected invariants.'
  } else {
    // Both non-zero
    status = exitCodesMatch ? 'failed' : 'changed'
    suggestedAction =
      'Both baseline and candidate checks failed. Review test assertions or build configuration.'
  }

  // Build transparent evidence trail
  const evidence: string[] = []

  evidence.push(
    `Baseline exit code: ${baseline.exitCode ?? 'null'} (${baseline.status.toUpperCase()}); Candidate exit code: ${candidate.exitCode ?? 'null'} (${candidate.status.toUpperCase()}).`
  )

  if (exitCodesMatch) {
    evidence.push(`Exit codes matched exactly (${baseline.exitCode ?? 0}).`)
  } else {
    evidence.push(
      `Exit code changed from ${baseline.exitCode ?? 'null'} to ${candidate.exitCode ?? 'null'}.`
    )
  }

  if (outputStatus === 'exact_match') {
    evidence.push('Observed stdout and stderr matched byte-for-byte.')
  } else if (outputStatus === 'normalized_match') {
    evidence.push(
      'Observed output matched after ANSI color sequence and timestamp/duration normalization.'
    )
  } else {
    evidence.push(
      'Observed output differed between baseline and candidate runs after normalization.'
    )
  }

  const durationSign = durationDiffMs >= 0 ? `+${durationDiffMs}` : `${durationDiffMs}`
  evidence.push(
    `Duration: Baseline ${baseline.durationMs}ms vs. Candidate ${candidate.durationMs}ms (${durationSign}ms).`
  )

  evidence.push(
    `Environment: Baseline ran on Node.js ${baseline.environment.nodeVersion} (${baseline.environment.platform}); Candidate ran on Node.js ${candidate.environment.nodeVersion} (${candidate.environment.platform}).`
  )

  // Extract snippet previews (first 300 chars)
  const truncateSnippet = (str: string, maxLen = 300): string => {
    if (!str) return ''
    return str.length > maxLen ? `${str.slice(0, maxLen)}... [truncated]` : str
  }

  return {
    checkId: baseline.checkId,
    status,
    outputStatus,
    baselineSummary: {
      id: baseline.id,
      exitCode: baseline.exitCode,
      status: baseline.status,
      durationMs: baseline.durationMs,
      timestamp: baseline.timestamp
    },
    candidateSummary: {
      id: candidate.id,
      exitCode: candidate.exitCode,
      status: candidate.status,
      durationMs: candidate.durationMs,
      timestamp: candidate.timestamp
    },
    exitCodeDiff: {
      baseline: baseline.exitCode,
      candidate: candidate.exitCode,
      changed: !exitCodesMatch
    },
    durationDiffMs,
    evidence,
    stdoutSnippet: {
      baseline: truncateSnippet(baseline.stdout),
      candidate: truncateSnippet(candidate.stdout)
    },
    ...(baseline.stderr || candidate.stderr
      ? {
          stderrSnippet: {
            baseline: truncateSnippet(baseline.stderr),
            candidate: truncateSnippet(candidate.stderr)
          }
        }
      : {}),
    suggestedAction,
    limitations: [
      'Static verification and test passing prove consistency under tested scenarios only.',
      'Passing tests is not mathematical proof of total or universal behavioral equivalence.',
      'Observable outputs depend on deterministic fixtures; non-deterministic tests may trigger false output divergences.'
    ]
  }
}
