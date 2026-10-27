import type {
  CompatibilityFinding,
  CompatibilityReport,
  DependencyInventory
} from '../../preload/index.d'

export interface CompatibilityAnalysisOptions {
  targetNodeVersion?: string
}

interface Semver {
  major: number
  minor: number
  patch: number
}

function parseSemver(v: string): Semver | null {
  const match = v.trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  if (!match) return null
  return {
    major: parseInt(match[1], 10),
    minor: match[2] !== undefined ? parseInt(match[2], 10) : 0,
    patch: match[3] !== undefined ? parseInt(match[3], 10) : 0
  }
}

function compareSemver(a: Semver, b: Semver): number {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  return a.patch - b.patch
}

function satisfiesCondition(target: Semver, op: string, rangeVer: Semver): boolean {
  const cmp = compareSemver(target, rangeVer)
  switch (op) {
    case '>=':
      return cmp >= 0
    case '>':
      return cmp > 0
    case '<=':
      return cmp <= 0
    case '<':
      return cmp < 0
    case '=':
    case '':
      return cmp === 0
    default:
      return false
  }
}

function satisfiesClause(target: Semver, clause: string): boolean {
  const tokens = clause.trim().split(/\s+/)
  for (const token of tokens) {
    if (!token || token === '*') continue

    // Handle ^X.Y.Z
    if (token.startsWith('^')) {
      const ver = parseSemver(token.slice(1))
      if (!ver) continue
      if (compareSemver(target, ver) < 0) return false
      const upper: Semver = { major: ver.major + 1, minor: 0, patch: 0 }
      if (compareSemver(target, upper) >= 0) return false
      continue
    }

    // Handle ~X.Y.Z
    if (token.startsWith('~')) {
      const ver = parseSemver(token.slice(1))
      if (!ver) continue
      if (compareSemver(target, ver) < 0) return false
      const upper: Semver = { major: ver.major, minor: ver.minor + 1, patch: 0 }
      if (compareSemver(target, upper) >= 0) return false
      continue
    }

    // Handle X.x or X.*
    const wildcardMatch = token.match(/^(\d+)\.(?:x|\*)$/i)
    if (wildcardMatch) {
      const major = parseInt(wildcardMatch[1], 10)
      if (target.major !== major) return false
      continue
    }

    // Handle operators: >=, <=, >, <, =
    const opMatch = token.match(/^(>=|<=|>|<|=)?(.+)$/)
    if (opMatch) {
      const op = opMatch[1] || '='
      const ver = parseSemver(opMatch[2])
      if (ver && !satisfiesCondition(target, op, ver)) {
        return false
      }
    }
  }
  return true
}

/**
 * Checks if a target version satisfies a semver range string.
 */
export function checkSemverRange(targetVersion: string, rangeString: string): boolean {
  if (!rangeString || rangeString.trim() === '*' || rangeString.trim() === '') {
    return true
  }

  // Normalize target version (e.g. "20" -> "20.0.0")
  const normalizedTarget = targetVersion.includes('.') ? targetVersion : `${targetVersion}.0.0`
  const target = parseSemver(normalizedTarget)
  if (!target) return false

  const clauses = rangeString.split('||')
  return clauses.some((clause) => satisfiesClause(target, clause))
}

function isTestFile(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return (
    lower.includes('.test.') ||
    lower.includes('.spec.') ||
    lower.includes('/__tests__/') ||
    lower.startsWith('__tests__/') ||
    lower.includes('/tests/') ||
    lower.startsWith('tests/') ||
    lower.includes('/test/') ||
    lower.startsWith('test/')
  )
}

/**
 * Evaluates deterministic compatibility rules against the project inventory.
 */
export function evaluateCompatibilityRules(
  inventory: DependencyInventory,
  options: CompatibilityAnalysisOptions = {}
): CompatibilityReport {
  const findings: CompatibilityFinding[] = []
  const targetNodeVersion = options.targetNodeVersion || '20.0.0'
  const normalizedTarget = targetNodeVersion.replace(/^v/, '')

  // 1. Rule: Node.js Engine Range Conflict
  const declaredNodeEngine = inventory.engines.node
  if (declaredNodeEngine) {
    const isCompatible = checkSemverRange(normalizedTarget, declaredNodeEngine)
    if (!isCompatible) {
      findings.push({
        id: 'RULE-NODE-ENGINE-CONFLICT',
        ruleId: 'NODE_ENGINE_CONFLICT',
        title: 'Target Node.js version conflicts with declared engines requirement',
        severity: 'error',
        confidence: 'confirmed',
        file: 'package.json',
        explanation: `The project specifies engines.node '${declaredNodeEngine}', which is incompatible with target Node.js version v${normalizedTarget}.`,
        evidence: `Declared engines.node: "${declaredNodeEngine}" does not satisfy target version v${normalizedTarget}.`,
        suggestedSteps: `Update the engines.node field in package.json to include v${normalizedTarget} (e.g. ">=${normalizedTarget.split('.')[0]}") or adjust the target runtime environment.`,
        limitations:
          'Package managers (such as npm with engine-strict) will reject installations if the running Node.js version falls outside this range.'
      })
    }
  }

  // 2. Rule: Undeclared External Dependencies
  for (const usage of inventory.externalImports) {
    if (!usage.isDeclared) {
      const firstUsage = usage.importedBy[0]
      const isOnlyInTests = usage.importedBy.every((u) => isTestFile(u.file))

      findings.push({
        id: `RULE-UNDECLARED-DEP-${usage.packageName}`,
        ruleId: 'UNDECLARED_DEPENDENCY',
        title: `Undeclared external package '${usage.packageName}' is imported`,
        severity: isOnlyInTests ? 'warning' : 'error',
        confidence: 'confirmed',
        file: firstUsage?.file,
        line: firstUsage?.line,
        explanation: `The package '${usage.packageName}' is imported in source code but is missing from package.json dependencies, devDependencies, or peerDependencies.`,
        evidence: `Package '${usage.packageName}' is imported in ${usage.importedBy.length} location(s), including ${firstUsage?.file}:${firstUsage?.line}. No declaration found in package.json.`,
        suggestedSteps: isOnlyInTests
          ? `Add '${usage.packageName}' to devDependencies in package.json.`
          : `Add '${usage.packageName}' to dependencies in package.json.`,
        limitations:
          'If this package is provided by a parent monorepo workspace or global environment, it may resolve at build time but will fail in isolated deployments.'
      })
    }
  }

  // 3. Rule: devDependencies Imported in Production Code
  for (const usage of inventory.externalImports) {
    if (usage.declarationCategory === 'devDependency') {
      const prodUsages = usage.importedBy.filter((u) => !isTestFile(u.file))
      if (prodUsages.length > 0) {
        const firstProd = prodUsages[0]
        findings.push({
          id: `RULE-DEV-DEP-PROD-${usage.packageName}`,
          ruleId: 'DEV_DEPENDENCY_IN_PRODUCTION',
          title: `Development dependency '${usage.packageName}' imported in production code`,
          severity: 'warning',
          confidence: 'confirmed',
          file: firstProd.file,
          line: firstProd.line,
          explanation: `The package '${usage.packageName}' is declared under devDependencies, but is imported in production code (${firstProd.file}).`,
          evidence: `Imported in non-test file ${firstProd.file}:${firstProd.line}, but declared in devDependencies.`,
          suggestedSteps: `Move '${usage.packageName}' from devDependencies to dependencies in package.json so it is included in production installs.`,
          limitations:
            'If the project uses a bundler (like Vite, esbuild, or Rollup) that inlines dependencies into a single output file, missing runtime dependencies might not affect packaged binaries, but will fail standard Node.js server/production deployments.'
        })
      }
    }
  }

  // 4. Rule: Unresolved Local Relative Imports
  for (const unresolved of inventory.unresolvedImports) {
    findings.push({
      id: `RULE-UNRESOLVED-IMPORT-${unresolved.file}-${unresolved.line}`,
      ruleId: 'UNRESOLVED_LOCAL_IMPORT',
      title: `Unresolved relative import '${unresolved.specifier}'`,
      severity: 'error',
      confidence: 'confirmed',
      file: unresolved.file,
      line: unresolved.line,
      explanation: `Relative import '${unresolved.specifier}' in '${unresolved.file}' could not be resolved to any candidate file or directory index.`,
      evidence: `File '${unresolved.file}' at line ${unresolved.line} imports '${unresolved.specifier}'. Neither direct file nor extensions (.ts, .tsx, .js, .jsx) or index files exist.`,
      suggestedSteps: `Verify the relative path spelling, file extension, or check if the target file was deleted or renamed.`,
      limitations:
        'Custom tsconfig path aliases (such as @/*) or runtime loaders that rewrite paths are not evaluated as relative imports.'
    })
  }

  // 5. Rule: Cyclic Local Dependencies
  for (let i = 0; i < inventory.cyclicImports.length; i++) {
    const cycle = inventory.cyclicImports[i]
    findings.push({
      id: `RULE-CYCLIC-IMPORT-${i}`,
      ruleId: 'CYCLIC_DEPENDENCY',
      title: `Circular import cycle detected between local modules`,
      severity: 'warning',
      confidence: 'potential',
      file: cycle[0],
      explanation: `A circular dependency exists among local source files: ${cycle.join(' -> ')}.`,
      evidence: `Cycle trace: ${cycle.join(' -> ')}.`,
      suggestedSteps: `Refactor shared interfaces, types, or utilities into a separate leaf module to break the cycle.`,
      limitations:
        'Circular imports are syntactically permitted in ES Modules, but can cause uninitialized export bindings (ReferenceError or undefined) if accessed during top-level evaluation.'
    })
  }

  // 6. Rule: Deprecated Node Built-in Modules
  const targetMajor = parseSemver(normalizedTarget)?.major ?? 20
  for (const builtin of inventory.importedBuiltins) {
    if (builtin.name === 'punycode' && targetMajor >= 21) {
      findings.push({
        id: `RULE-DEPRECATED-BUILTIN-punycode`,
        ruleId: 'DEPRECATED_BUILTIN_MODULE',
        title: `Imported Node.js built-in 'punycode' is deprecated in Node.js 21+`,
        severity: 'warning',
        confidence: 'confirmed',
        file: builtin.files[0],
        explanation: `The 'punycode' module has been deprecated since Node.js v21.0.0 and emits a DEP0040 deprecation warning at runtime.`,
        evidence: `Imported in ${builtin.files.join(', ')} while targeting Node.js v${normalizedTarget}.`,
        suggestedSteps: `Migrate to the WHATWG URL API (URL, domainToASCII, domainToUnicode) or a userland alternative like the 'punycode/' package.`,
        limitations:
          'The module may still function in Node 21/22 but will produce runtime deprecation warnings and will be removed in future Node.js releases.'
      })
    } else if (builtin.name === 'domain') {
      findings.push({
        id: `RULE-DEPRECATED-BUILTIN-domain`,
        ruleId: 'DEPRECATED_BUILTIN_MODULE',
        title: `Imported Node.js built-in 'domain' is deprecated`,
        severity: 'warning',
        confidence: 'confirmed',
        file: builtin.files[0],
        explanation: `The 'domain' module is pending deprecation and is not recommended for new code.`,
        evidence: `Imported in ${builtin.files.join(', ')}.`,
        suggestedSteps: `Replace domain-based error handling with async/await, try/catch blocks, and AsyncLocalStorage.`,
        limitations: 'Static presence of domain import indicates legacy error handling patterns.'
      })
    }
  }

  // 7. Rule: Module Format Configuration Warnings
  if (inventory.moduleType === 'module') {
    const hasLegacyTsNode = inventory.declaredDependencies.some(
      (d) => d.name === 'ts-node' && !d.version.includes('esm')
    )
    if (hasLegacyTsNode) {
      findings.push({
        id: 'RULE-MODULE-FORMAT-TSNODE',
        ruleId: 'MODULE_FORMAT_MISMATCH',
        title: 'ESM project format configured with standard ts-node',
        severity: 'info',
        confidence: 'potential',
        file: 'package.json',
        explanation:
          'The project specifies "type": "module", but declares standard ts-node which defaults to CommonJS execution.',
        evidence: 'package.json declares "type": "module" alongside ts-node dependency.',
        suggestedSteps:
          'Use "ts-node-esm" or configure "ts-node": { "esm": true } in tsconfig.json.',
        limitations:
          'If execution scripts already invoke ts-node with --esm flag, this configuration will function correctly.'
      })
    }
  }

  // 8. Rule: Unverified Peer Dependencies
  const peerDeps = inventory.declaredDependencies.filter((d) => d.category === 'peerDependency')
  if (peerDeps.length > 0) {
    findings.push({
      id: 'RULE-UNVERIFIED-PEER-DEPS',
      ruleId: 'UNVERIFIED_PEER_DEPENDENCY',
      title: 'Declared peer dependencies require environment verification',
      severity: 'info',
      confidence: 'unverified',
      file: 'package.json',
      explanation: `The project declares ${peerDeps.length} peer dependenc(ies) (${peerDeps.map((p) => p.name).join(', ')}).`,
      evidence: `Declared peerDependencies: ${peerDeps.map((p) => `${p.name}@${p.version}`).join(', ')}.`,
      suggestedSteps: `Verify that consuming applications or host environments install matching versions of these peer dependencies using 'npm ls' or 'pnpm ls'.`,
      limitations:
        'Peer dependency compatibility cannot be fully verified without the installed node_modules tree or an active host package.'
    })
  }

  // Summarize findings
  let errorsCount = 0
  let warningsCount = 0
  let infoCount = 0
  let confirmedCount = 0
  let potentialCount = 0
  let unverifiedCount = 0

  for (const f of findings) {
    if (f.severity === 'error') errorsCount++
    else if (f.severity === 'warning') warningsCount++
    else if (f.severity === 'info') infoCount++

    if (f.confidence === 'confirmed') confirmedCount++
    else if (f.confidence === 'potential') potentialCount++
    else if (f.confidence === 'unverified') unverifiedCount++
  }

  return {
    targetNodeVersion: normalizedTarget,
    findings,
    summary: {
      totalFindings: findings.length,
      errorsCount,
      warningsCount,
      infoCount,
      confirmedCount,
      potentialCount,
      unverifiedCount
    },
    inventory
  }
}
