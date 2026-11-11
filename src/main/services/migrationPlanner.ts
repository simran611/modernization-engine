import type {
  DependencyInventory,
  ProjectSummary,
  VerificationCheck,
  ModernizationTarget,
  ImpactItem,
  ImpactAnalysisSummary,
  MigrationPlan,
  MigrationStep,
  ModernizationAnalysisResult
} from '../../preload/index.d'

/**
 * Extracts the leading major version integer from a version specifier.
 * E.g., "^18.3.1" -> 18, "v20.0.0" -> 20, ">=16.0.0" -> 16.
 */
export function parseMajorVersion(versionStr: string): number | null {
  if (!versionStr) return null
  const cleaned = versionStr.replace(/^[^\d]*/, '')
  const match = cleaned.match(/^(\d+)/)
  return match ? parseInt(match[1], 10) : null
}

/**
 * Checks if target represents a major version increment over current.
 */
export function isMajorUpgrade(currentVersion: string, targetVersion: string): boolean {
  const currentMajor = parseMajorVersion(currentVersion)
  const targetMajor = parseMajorVersion(targetVersion)

  if (currentMajor !== null && targetMajor !== null) {
    return targetMajor > currentMajor
  }
  return false
}

/**
 * Constructs a reverse dependency map from the local import graph:
 * If fileA imports fileB, then reverse map associates fileB -> Set of files that import fileB.
 */
export function buildReverseGraph(localGraph?: Record<string, string[]>): Map<string, Set<string>> {
  const reverse = new Map<string, Set<string>>()
  if (!localGraph) return reverse

  for (const [importer, importedList] of Object.entries(localGraph)) {
    for (const imported of importedList) {
      if (!reverse.has(imported)) {
        reverse.set(imported, new Set())
      }
      reverse.get(imported)!.add(importer)
    }
  }

  return reverse
}

export interface TraversalResult {
  results: Array<{ file: string; depth: number; chain: string[] }>
  hasDeeperNodesOmitted: boolean
}

/**
 * Discovers downstream local dependents using Breadth-First Search up to a maximum depth.
 * Tracks whether any unvisited dependents at maxDepth were omitted due to the depth boundary.
 */
export function traceDownstreamDependents(
  directFiles: string[],
  reverseGraph: Map<string, Set<string>>,
  rootPackageName: string,
  maxDepth = 3
): TraversalResult {
  const results: Array<{ file: string; depth: number; chain: string[] }> = []
  const visited = new Set<string>(directFiles)
  let hasDeeperNodesOmitted = false

  interface QueueNode {
    file: string
    depth: number
    chain: string[]
  }

  const queue: QueueNode[] = directFiles.map((file) => ({
    file,
    depth: 0,
    chain: [rootPackageName, file]
  }))

  while (queue.length > 0) {
    const current = queue.shift()!

    const dependents = reverseGraph.get(current.file)
    if (!dependents || dependents.size === 0) continue

    if (current.depth >= maxDepth) {
      for (const dep of dependents) {
        if (!visited.has(dep)) {
          hasDeeperNodesOmitted = true
        }
      }
      continue
    }

    for (const dep of dependents) {
      if (!visited.has(dep)) {
        visited.add(dep)
        const nextNode: QueueNode = {
          file: dep,
          depth: current.depth + 1,
          chain: [...current.chain, dep]
        }
        results.push(nextNode)
        queue.push(nextNode)
      }
    }
  }

  return { results, hasDeeperNodesOmitted }
}

/**
 * Detects common modernization targets based on project dependencies and runtime declarations.
 */
export function getSuggestedModernizationTargets(
  _project: ProjectSummary,
  inventory: DependencyInventory
): ModernizationTarget[] {
  const targets: ModernizationTarget[] = []
  const declaredMap = new Map(inventory.declaredDependencies.map((d) => [d.name, d.version]))

  // 1. React Upgrade Target
  if (declaredMap.has('react')) {
    const currentReact = declaredMap.get('react')!
    targets.push({
      id: 'target:react-19',
      type: 'dependency_upgrade',
      title: 'Upgrade React to v19',
      description: 'Modernize React and coupled ecosystem packages to React 19 architecture.',
      packageName: 'react',
      currentVersion: currentReact,
      targetVersion: '^19.0.0'
    })
  }

  // 2. TypeScript Upgrade Target
  if (declaredMap.has('typescript')) {
    const currentTs = declaredMap.get('typescript')!
    targets.push({
      id: 'target:typescript-5',
      type: 'dependency_upgrade',
      title: 'Upgrade TypeScript Compiler',
      description: 'Update TypeScript compiler to latest stable 5.x releases.',
      packageName: 'typescript',
      currentVersion: currentTs,
      targetVersion: '^5.9.0'
    })
  }

  // 3. Node.js Runtime Upgrade Target
  const currentEngine = inventory.engines.node || '>=18.0.0'
  targets.push({
    id: 'target:node-22-lts',
    type: 'runtime_upgrade',
    title: 'Migrate to Node.js 22 (LTS)',
    description: 'Modernize runtime target to Active Node.js 22 LTS with updated V8 engine.',
    currentVersion: currentEngine,
    targetVersion: '22.0.0'
  })

  // 4. Vite Upgrade Target
  if (declaredMap.has('vite')) {
    const currentVite = declaredMap.get('vite')!
    targets.push({
      id: 'target:vite-6',
      type: 'dependency_upgrade',
      title: 'Upgrade Vite Build Tool',
      description: 'Migrate bundling configuration and plugins to Vite 6.',
      packageName: 'vite',
      currentVersion: currentVite,
      targetVersion: '^6.0.0'
    })
  }

  // 5. Electron Upgrade Target
  if (declaredMap.has('electron')) {
    const currentElectron = declaredMap.get('electron')!
    targets.push({
      id: 'target:electron-latest',
      type: 'dependency_upgrade',
      title: 'Upgrade Electron Desktop Runtime',
      description: 'Update Electron to latest major release for security and Chromium patches.',
      packageName: 'electron',
      currentVersion: currentElectron,
      targetVersion: '^34.0.0'
    })
  }

  // 6. Legacy package replacement (e.g. moment -> date-fns)
  if (declaredMap.has('moment')) {
    const currentMoment = declaredMap.get('moment')!
    targets.push({
      id: 'target:replace-moment',
      type: 'package_replacement',
      title: 'Replace Moment.js with date-fns',
      description: 'Replace monolithic mutable Moment.js with modular, tree-shakeable date-fns.',
      packageName: 'moment',
      replacementPackage: 'date-fns',
      currentVersion: currentMoment,
      targetVersion: '^4.0.0'
    })
  }

  return targets
}

/**
 * Analyzes the potential impact across code, manifests, and configurations for a chosen modernization target,
 * and generates a deterministic, verified migration plan.
 */
export function analyzeModernizationImpact(
  inventory: DependencyInventory,
  project: ProjectSummary,
  target: ModernizationTarget,
  verificationChecks: VerificationCheck[]
): ModernizationAnalysisResult {
  const items: ImpactItem[] = []
  const availableCheckIds = verificationChecks.filter((c) => c.isAvailable).map((c) => c.id)
  const isMajor = isMajorUpgrade(target.currentVersion, target.targetVersion)
  let hasDeeperNodesOmitted = false

  // -------------------------------------------------------------
  // 1. Package Replacement Target Analysis
  // -------------------------------------------------------------
  if (target.type === 'package_replacement') {
    const pkgName = target.packageName || ''
    const replName = target.replacementPackage || target.targetVersion || 'replacement-package'
    const declaredDep = inventory.declaredDependencies.find((d) => d.name === pkgName)

    if (declaredDep) {
      items.push({
        id: `impact:manifest:replace:${pkgName}`,
        target: 'package.json',
        category: 'manifest_declaration',
        severity: 'high',
        confidence: 'confirmed',
        explanation: `Package replacement requires removing "${pkgName}" (${declaredDep.version}) and installing "${replName}" (${target.targetVersion}) in package.json.`,
        evidence: `Remove: "${pkgName}": "${declaredDep.version}", Add: "${replName}": "${target.targetVersion}"`,
        reason: 'Cross-package library replacement in manifest',
        depth: 0,
        dependencyChain: [pkgName, 'package.json'],
        recommendedChecks: availableCheckIds.filter(
          (c) => c === 'check:typecheck' || c === 'check:build'
        )
      })
    } else if (pkgName) {
      items.push({
        id: `impact:manifest:undeclared:${pkgName}`,
        target: 'package.json',
        category: 'manifest_declaration',
        severity: 'unverified',
        confidence: 'unverified',
        explanation: `Target package "${pkgName}" is not explicitly declared in package.json. Replacement scope cannot be fully verified locally.`,
        evidence: `package.json lacks "${pkgName}"`,
        reason: 'Undeclared package replacement target',
        depth: 0,
        dependencyChain: [pkgName, 'package.json'],
        recommendedChecks: availableCheckIds
      })
    }

    // Direct replacement call-sites: 100% breaking change for every direct consumer
    const usage = inventory.externalImports.find((u) => u.packageName === pkgName)
    const directFiles: string[] = []

    if (usage && usage.importedBy.length > 0) {
      for (const loc of usage.importedBy) {
        if (!directFiles.includes(loc.file)) {
          directFiles.push(loc.file)
        }

        items.push({
          id: `impact:direct:replace:${loc.file}:${loc.line}`,
          target: loc.file,
          category: 'direct_import',
          severity: 'high',
          confidence: 'confirmed',
          explanation: `Direct replacement call-site: file imports "${pkgName}". Migrating to "${replName}" requires complete API refactoring (imports, method signatures, return structures), not an in-place version update.`,
          evidence: `${loc.file}:${loc.line} (imports "${pkgName}", migrating to "${replName}")`,
          reason: 'Cross-package library replacement call-site (mandatory API rewrite)',
          depth: 0,
          dependencyChain: [pkgName, loc.file],
          recommendedChecks: availableCheckIds.filter(
            (c) => c === 'check:typecheck' || c === 'check:test'
          ),
          line: loc.line
        })
      }
    }

    // Downstream local dependents consuming replaced module
    const reverseGraph = buildReverseGraph(inventory.localGraph)
    const traversal = traceDownstreamDependents(directFiles, reverseGraph, pkgName, 3)
    hasDeeperNodesOmitted = traversal.hasDeeperNodesOmitted

    for (const ds of traversal.results) {
      items.push({
        id: `impact:indirect:replace:${ds.file}`,
        target: ds.file,
        category: 'indirect_dependent',
        severity: ds.depth === 1 ? 'medium' : 'low',
        confidence: 'potential',
        explanation: `Downstream local dependent (depth ${ds.depth}). Consumes local modules that use "${pkgName}". Replacing "${pkgName}" with "${replName}" may change data structures or method return types passed across module boundaries.`,
        evidence: `Dependency chain (depth ${ds.depth}): ${ds.chain.join(' ➔ ')}`,
        reason: `Downstream local dependency consuming replaced library (depth ${ds.depth})`,
        depth: ds.depth,
        dependencyChain: ds.chain,
        recommendedChecks: availableCheckIds.filter((c) => c === 'check:test')
      })
    }
  }

  // -------------------------------------------------------------
  // 2. Dependency Upgrade Target Analysis
  // -------------------------------------------------------------
  if (target.type === 'dependency_upgrade') {
    const pkgName = target.packageName || ''
    const declaredDep = inventory.declaredDependencies.find((d) => d.name === pkgName)
    const matchingFinding = project.compatibilityReport?.findings.find(
      (f) =>
        f.evidence?.includes(pkgName) ||
        f.file?.includes(pkgName) ||
        f.ruleId.toLowerCase().includes(pkgName.toLowerCase())
    )

    if (declaredDep) {
      items.push({
        id: `impact:manifest:${pkgName}`,
        target: 'package.json',
        category: 'manifest_declaration',
        severity: isMajor ? 'medium' : 'low',
        confidence: 'confirmed',
        explanation: isMajor
          ? `Declared in package.json under "${declaredDep.category}" at "${declaredDep.version}". Upgrading across major version boundary (${target.currentVersion} ➔ ${target.targetVersion}) poses dependency resolution and transitive peer risks.`
          : `Routine minor/patch dependency update in package.json under "${declaredDep.category}" (${target.currentVersion} ➔ ${target.targetVersion}).`,
        evidence: `"${pkgName}": "${declaredDep.version}"`,
        reason: isMajor
          ? 'Major version upgrade in package.json'
          : 'Minor/patch dependency update in package.json',
        depth: 0,
        dependencyChain: [pkgName, 'package.json'],
        recommendedChecks: availableCheckIds.filter(
          (c) => c === 'check:typecheck' || c === 'check:build'
        )
      })
    } else if (pkgName) {
      items.push({
        id: `impact:manifest:undeclared:${pkgName}`,
        target: 'package.json',
        category: 'manifest_declaration',
        severity: 'unverified',
        confidence: 'unverified',
        explanation: `Package "${pkgName}" is not explicitly listed in package.json dependencies. Local risk cannot be verified without manifest declaration.`,
        evidence: `package.json lacks "${pkgName}"`,
        reason: 'Undeclared dependency upgrade target',
        depth: 0,
        dependencyChain: [pkgName, 'package.json'],
        recommendedChecks: availableCheckIds
      })
    }

    // Direct source imports
    const usage = inventory.externalImports.find((u) => u.packageName === pkgName)
    const directFiles: string[] = []

    if (usage && usage.importedBy.length > 0) {
      for (const loc of usage.importedBy) {
        if (!directFiles.includes(loc.file)) {
          directFiles.push(loc.file)
        }

        const isDeclared = Boolean(declaredDep)
        const itemSeverity = !isDeclared
          ? 'unverified'
          : matchingFinding
            ? 'high'
            : isMajor
              ? 'medium'
              : 'low'

        const itemConfidence = !isDeclared ? 'unverified' : 'confirmed'

        const explanation = !isDeclared
          ? `Directly imports "${pkgName}", but package is undeclared in package.json. Exact installed version and risk cannot be verified locally.`
          : matchingFinding
            ? `Known compatibility finding and major version contract shift in "${pkgName}" (${target.currentVersion} ➔ ${target.targetVersion}). Direct import requires verification.`
            : isMajor
              ? `Major version upgrade for "${pkgName}" (${target.currentVersion} ➔ ${target.targetVersion}). Potential breaking API changes require compiler typechecking and test verification.`
              : `Minor/patch version upgrade for "${pkgName}" (${target.currentVersion} ➔ ${target.targetVersion}). Under Semantic Versioning, backwards compatibility is preserved; breaking changes are unexpected.`

        items.push({
          id: `impact:direct:${loc.file}:${loc.line}`,
          target: loc.file,
          category: 'direct_import',
          severity: itemSeverity,
          confidence: itemConfidence,
          explanation,
          evidence: `${loc.file}:${loc.line} (import/require "${pkgName}")`,
          reason: !isDeclared
            ? 'Undeclared dependency import call-site'
            : matchingFinding
              ? 'Direct import with known compatibility finding'
              : isMajor
                ? 'Direct source file import (major version upgrade)'
                : 'Direct source file import (minor/patch upgrade)',
          depth: 0,
          dependencyChain: [pkgName, loc.file],
          recommendedChecks: availableCheckIds.filter(
            (c) => c === 'check:typecheck' || c === 'check:test'
          ),
          line: loc.line
        })
      }
    }

    // Indirect downstream local file dependents
    const reverseGraph = buildReverseGraph(inventory.localGraph)
    const traversal = traceDownstreamDependents(directFiles, reverseGraph, pkgName, 3)
    hasDeeperNodesOmitted = traversal.hasDeeperNodesOmitted

    for (const ds of traversal.results) {
      items.push({
        id: `impact:indirect:${ds.file}`,
        target: ds.file,
        category: 'indirect_dependent',
        severity: 'low',
        confidence: 'potential',
        explanation: `Downstream local dependent (depth ${ds.depth}). Imports modules that depend on "${pkgName}". Verify that upstream changes don't affect consumed APIs.`,
        evidence: `Dependency chain (depth ${ds.depth}): ${ds.chain.join(' ➔ ')}`,
        reason: `Downstream local dependency (depth ${ds.depth})`,
        depth: ds.depth,
        dependencyChain: ds.chain,
        recommendedChecks: availableCheckIds.filter((c) => c === 'check:test')
      })
    }

    // Check coupled companion packages and peer dependencies
    if (pkgName === 'react') {
      const companionDeps = ['react-dom', '@types/react', '@types/react-dom']
      for (const comp of companionDeps) {
        const found = inventory.declaredDependencies.find((d) => d.name === comp)
        if (found) {
          items.push({
            id: `impact:companion:${comp}`,
            target: 'package.json',
            category: 'peer_dependency',
            severity: isMajor ? 'high' : 'medium',
            confidence: 'confirmed',
            explanation: `Coupled companion package "${comp}" (${found.version}) must be kept in lockstep with react to prevent runtime dispatcher and type errors.`,
            evidence: `"${comp}": "${found.version}"`,
            reason: 'Tightly coupled ecosystem companion dependency',
            depth: 0,
            dependencyChain: ['react', comp],
            recommendedChecks: availableCheckIds.filter((c) => c === 'check:typecheck')
          })
        }
      }
    }

    // Relevant configuration files
    if (pkgName === 'typescript' && project.configFiles.includes('tsconfig.json')) {
      items.push({
        id: 'impact:config:tsconfig',
        target: 'tsconfig.json',
        category: 'configuration',
        severity: 'medium',
        confidence: 'confirmed',
        explanation:
          'TypeScript configuration options and compiler strictness rules may require alignment for the target compiler version.',
        evidence: 'tsconfig.json exists in root',
        reason: 'Compiler configuration file',
        depth: 0,
        dependencyChain: [pkgName, 'tsconfig.json'],
        recommendedChecks: ['check:typecheck']
      })
    }
  }

  // -------------------------------------------------------------
  // 3. Node.js Runtime Upgrade Analysis
  // -------------------------------------------------------------
  if (target.type === 'runtime_upgrade') {
    const currentEngine = inventory.engines.node
    const hasEngineConflict =
      currentEngine &&
      (currentEngine.includes('<') ||
        currentEngine.startsWith('=18') ||
        currentEngine.startsWith('18') ||
        currentEngine.startsWith('~18') ||
        currentEngine.startsWith('^18'))

    items.push({
      id: 'impact:runtime:engines',
      target: 'package.json',
      category: 'engine_requirement',
      severity: hasEngineConflict ? 'high' : currentEngine ? 'medium' : 'low',
      confidence: 'confirmed',
      explanation: currentEngine
        ? hasEngineConflict
          ? `Declared engines.node is "${currentEngine}", which conflicts with target Node.js ${target.targetVersion}. Package managers may reject installation.`
          : `Declared engines.node is "${currentEngine}". Must be verified to permit Node.js ${target.targetVersion}.`
        : `No engines.node declared. Recommend specifying "${target.targetVersion}" to ensure reproducible runtime environments.`,
      evidence: `engines.node: "${currentEngine || 'undefined'}"`,
      reason: hasEngineConflict
        ? 'Engine requirement conflicts with target runtime'
        : 'Host runtime compatibility constraint',
      depth: 0,
      dependencyChain: ['Node.js', 'package.json'],
      recommendedChecks: availableCheckIds
    })

    // Check deprecated built-in modules
    for (const builtin of inventory.importedBuiltins) {
      if (builtin.name === 'punycode' || builtin.name === 'domain' || builtin.name === 'sys') {
        items.push({
          id: `impact:builtin:${builtin.name}`,
          target: builtin.files[0] || 'source',
          category: 'direct_import',
          severity: 'high',
          confidence: 'confirmed',
          explanation: `Built-in module "${builtin.name}" is deprecated or removed in newer Node.js releases (e.g. Node 21+). Will throw runtime errors or deprecation warnings.`,
          evidence: `Imported in ${builtin.files.length} file(s) (e.g. ${builtin.files.slice(0, 2).join(', ')})`,
          reason: 'Deprecated runtime built-in module',
          depth: 0,
          dependencyChain: ['Node.js', builtin.name, builtin.files[0] || 'source'],
          recommendedChecks: availableCheckIds.filter(
            (c) => c === 'check:typecheck' || c === 'check:test'
          )
        })
      }
    }

    // Config files impacted by Node runtime
    for (const cfg of project.configFiles) {
      if (cfg.startsWith('tsconfig') || cfg === 'package.json') {
        items.push({
          id: `impact:runtime:config:${cfg}`,
          target: cfg,
          category: 'configuration',
          severity: 'low',
          confidence: 'potential',
          explanation: `Configuration file "${cfg}" may contain target compilation settings (e.g. ES2022/ES2024).`,
          evidence: `${cfg} detected in project`,
          reason: 'Runtime build / compilation configuration',
          depth: 0,
          dependencyChain: ['Node.js', cfg],
          recommendedChecks: availableCheckIds.filter((c) => c === 'check:build')
        })
      }
    }
  }

  // -------------------------------------------------------------
  // 4. Verification Surface Linking
  // -------------------------------------------------------------
  for (const check of verificationChecks) {
    if (check.isAvailable) {
      items.push({
        id: `impact:verification:${check.id}`,
        target: check.name,
        category: 'verification_surface',
        severity: 'low',
        confidence: 'confirmed',
        explanation: `Available verification check "${check.name}" (${check.commandDisplay}) must be used to establish a pre-migration baseline and verify candidate changes.`,
        evidence: `Available check: ${check.commandDisplay}`,
        reason: 'Verification safety surface',
        depth: 0,
        dependencyChain: [check.id],
        recommendedChecks: [check.id]
      })
    }
  }

  // Compute metric breakdowns
  const directImports = items.filter((i) => i.category === 'direct_import')
  const indirectDependents = items.filter((i) => i.category === 'indirect_dependent')

  const uniqueFiles = new Set<string>()
  for (const item of items) {
    if (item.category === 'direct_import' || item.category === 'indirect_dependent') {
      uniqueFiles.add(item.target)
    }
  }

  const severityBreakdown = {
    high: items.filter((i) => i.severity === 'high').length,
    medium: items.filter((i) => i.severity === 'medium').length,
    low: items.filter((i) => i.severity === 'low').length,
    unverified: items.filter((i) => i.severity === 'unverified').length
  }

  const confidenceBreakdown = {
    confirmed: items.filter((i) => i.confidence === 'confirmed').length,
    potential: items.filter((i) => i.confidence === 'potential').length,
    unverified: items.filter((i) => i.confidence === 'unverified').length
  }

  const coverageScope = {
    maxDepth: 3,
    traversalBounded: true,
    hasDeeperNodesOmitted,
    unresolvedImportsCount: inventory.unresolvedImports.length,
    disclaimer:
      'Local module graph traversal is strictly bounded to 3 hops from direct call-sites. External package internals, dynamic import() expressions, re-exported barrel aliases, and dependencies beyond depth 3 are not scanned. This analysis does not guarantee exhaustive or complete impact coverage.'
  }

  const summary: ImpactAnalysisSummary = {
    target,
    totalAffectedFiles: uniqueFiles.size,
    directImportCount: directImports.length,
    indirectDependentCount: indirectDependents.length,
    coverageScope,
    severityBreakdown,
    confidenceBreakdown,
    items
  }

  // -------------------------------------------------------------
  // 5. Construct Deterministic Migration Plan Framework
  // -------------------------------------------------------------
  const overallRisk: 'high' | 'medium' | 'low' | 'unverified' =
    severityBreakdown.high > 0 ? 'high' : severityBreakdown.medium > 0 ? 'medium' : 'low'

  const primaryRisks: string[] = []
  if (target.type === 'package_replacement') {
    primaryRisks.push(
      `Cross-package replacement from "${target.packageName}" to "${target.replacementPackage || target.targetVersion}" requires mandatory code refactoring across all call-sites.`
    )
  }
  if (severityBreakdown.high > 0) {
    primaryRisks.push(
      `High severity risks identified (${severityBreakdown.high} item(s)): active breaking changes, cross-package API divergence, or runtime deprecations.`
    )
  }
  if (directImports.length > 0) {
    primaryRisks.push(
      `${directImports.length} direct source file call-site(s) directly invoke this dependency.`
    )
  }
  if (indirectDependents.length > 0) {
    primaryRisks.push(
      `${indirectDependents.length} downstream local module(s) depend on direct call-sites (bounded to depth 3).`
    )
  }
  if (hasDeeperNodesOmitted) {
    primaryRisks.push(
      'Additional downstream dependents exist beyond depth 3 that were omitted due to the traversal boundary.'
    )
  }

  // Generate tailored 7-step roadmap framework based on target type
  const steps: MigrationStep[] = []

  if (target.type === 'package_replacement') {
    const pkgName = target.packageName || 'legacy-pkg'
    const replName = target.replacementPackage || target.targetVersion || 'new-pkg'

    steps.push(
      {
        stepNumber: 1,
        title: 'Audit Pre-Migration Compatibility & Baseline State',
        category: 'pre_migration',
        description: `Verify that the current codebase passes verification checks before beginning the ${pkgName} ➔ ${replName} replacement.`,
        rationale:
          'Establishing a clean starting point ensures that any subsequent failures are attributable to the library replacement.',
        affectedItems: ['package.json'],
        requiredChecks: availableCheckIds,
        isAutomated: false,
        guidance:
          'Review existing Compatibility Findings and ensure current test suite passes without pre-existing errors.',
        isApplicable: true
      },
      {
        stepNumber: 2,
        title: `Audit API Discrepancies Across Direct Call-Sites (${pkgName} ➔ ${replName})`,
        category: 'assessment',
        description: `Inspect all ${directImports.length} direct call-site(s) importing "${pkgName}" to map legacy function and method signatures to "${replName}" equivalents.`,
        rationale:
          'Library replacements rarely have 1:1 drop-in method parity. Signatures, immutability conventions, and formatting tokens require manual translation.',
        affectedItems: directImports.map((i) => i.target),
        requiredChecks: availableCheckIds.filter((c) => c === 'check:typecheck'),
        isAutomated: false,
        guidance: `Consult migration guide for ${pkgName} to ${replName}. Pay special attention to object mutation, date parsing, and error handling differences.`,
        isApplicable: directImports.length > 0
      },
      {
        stepNumber: 3,
        title: `Update Dependencies in package.json (Install ${replName} & Remove ${pkgName})`,
        category: 'assessment',
        description: `Install "${replName}" and remove "${pkgName}" from package.json dependencies.`,
        rationale:
          'Ensures the new library is resolvable by the package manager and cleans up deprecated monolithic dependencies.',
        affectedItems: ['package.json'],
        requiredChecks: [],
        isAutomated: false,
        guidance: `Run your package manager command externally: e.g. "npm install ${replName}" followed by "npm uninstall ${pkgName}".`,
        isApplicable: true
      },
      {
        stepNumber: 4,
        title: `Refactor Direct Call-Site Code to ${replName} APIs`,
        category: 'external_execution',
        description: `Rewrite imports and function calls in ${directImports.length} file(s) to consume "${replName}".`,
        rationale:
          'Modernization Engine operates strictly read-only. Source refactoring must be applied in your code editor.',
        affectedItems: directImports.map((i) => i.target),
        requiredChecks: [],
        isAutomated: false,
        guidance: `Replace import statements from "${pkgName}" with "${replName}", and update all method invocations accordingly.`,
        isApplicable: directImports.length > 0
      },
      {
        stepNumber: 5,
        title: 'Audit Downstream Local Modules Consuming Replaced Package',
        category: 'assessment',
        description: `Review ${indirectDependents.length} downstream local file(s) that consume modules wrapping "${pkgName}".`,
        rationale:
          'Verify that helper functions or data contracts returned by refactored modules do not break downstream consumers.',
        affectedItems: indirectDependents.map((i) => i.target),
        requiredChecks: availableCheckIds.filter((c) => c === 'check:test'),
        isAutomated: false,
        guidance:
          'Check that functions returning date/time objects now return native Date or replacement library types consistently.',
        isApplicable: indirectDependents.length > 0
      },
      {
        stepNumber: 6,
        title: 'Capture Baseline Verification Snapshot',
        category: 'verification_baseline',
        description:
          'Confirm that a baseline verification snapshot was captured prior to code refactoring.',
        rationale:
          'Provides the empirical comparator needed to prove behavioral preservation after refactoring.',
        affectedItems: ['Verification Engine'],
        requiredChecks: availableCheckIds,
        isAutomated: false,
        guidance:
          'In the Behavioral Verification tab, verify you have recorded a Baseline for static type checking and unit test suites.',
        isApplicable: true
      },
      {
        stepNumber: 7,
        title: 'Run Candidate Verification Suite & Detect Regressions',
        category: 'candidate_verification',
        description:
          'Execute the verification checks against the candidate codebase and review the comparison diffs.',
        rationale:
          'Detects compile errors, missing properties, broken assertions, or runtime exceptions caused by the replacement.',
        affectedItems: ['Verification Engine'],
        requiredChecks: availableCheckIds,
        isAutomated: false,
        guidance:
          'In the Behavioral Verification tab, run Candidate Verification and inspect the comparison verdict (PRESERVED vs REGRESSION DETECTED).',
        isApplicable: true
      }
    )
  } else if (target.type === 'runtime_upgrade') {
    steps.push(
      {
        stepNumber: 1,
        title: 'Review Node.js Runtime Compatibility & Deprecations',
        category: 'pre_migration',
        description: `Audit project for Node.js ${target.targetVersion} compatibility issues and engine constraint violations.`,
        rationale:
          'Confirms that runtime dependencies and built-ins do not trigger deprecation warnings or runtime crashes.',
        affectedItems: ['package.json'],
        requiredChecks: [],
        isAutomated: false,
        guidance:
          'Review the Compatibility Findings tab for NODE_ENGINE_CONFLICT and DEPRECATED_BUILTIN_MODULE findings.',
        isApplicable: true
      },
      {
        stepNumber: 2,
        title: 'Audit Deprecated or Removed Node.js Built-in Usage',
        category: 'assessment',
        description:
          'Inspect identified deprecated built-in imports (e.g. punycode, domain) and replace with modern standard APIs.',
        rationale:
          'Newer Node.js major versions deprecate or remove legacy core modules, causing unhandled runtime errors.',
        affectedItems: items.filter((i) => i.id.startsWith('impact:builtin')).map((i) => i.target),
        requiredChecks: availableCheckIds.filter((c) => c === 'check:typecheck'),
        isAutomated: false,
        guidance:
          'Replace "punycode" with userland "punycode/" or native URL API. Replace "domain" with modern async context or Promise error handlers.',
        isApplicable: items.some((i) => i.id.startsWith('impact:builtin'))
      },
      {
        stepNumber: 3,
        title: 'Update package.json engines.node Specification',
        category: 'assessment',
        description: `Update the engines.node field in package.json to declare support for Node.js ${target.targetVersion}.`,
        rationale:
          'Declares the supported runtime version so package managers and CI runners enforce runtime environment consistency.',
        affectedItems: ['package.json'],
        requiredChecks: [],
        isAutomated: false,
        guidance: `Edit package.json to specify: "engines": { "node": ">=${target.targetVersion}" }.`,
        isApplicable: true
      },
      {
        stepNumber: 4,
        title: 'Align Compiler & Bundler Configurations for Target Node Version',
        category: 'assessment',
        description:
          'Audit tsconfig.json and bundler configs to adopt newer ECMAScript target features supported by target runtime.',
        rationale:
          'Aligning compilation targets (e.g. ES2022/ES2024) enables native runtime optimizations and cleaner emitted code.',
        affectedItems: project.configFiles.filter((c) => c.startsWith('tsconfig')),
        requiredChecks: availableCheckIds.filter((c) => c === 'check:build'),
        isAutomated: false,
        guidance:
          'Check tsconfig.json target and moduleResolution settings against target Node.js version capabilities.',
        isApplicable: project.configFiles.some((c) => c.startsWith('tsconfig'))
      },
      {
        stepNumber: 5,
        title: 'Review Downstream Local Module Compatibility',
        category: 'assessment',
        description:
          'Verify that native add-ons and platform-specific scripts are compatible with target runtime architecture.',
        rationale:
          'Native binary modules (C++ addons) may require recompilation or node-gyp rebuild against target Node headers.',
        affectedItems: ['package.json'],
        requiredChecks: availableCheckIds.filter((c) => c === 'check:build'),
        isAutomated: false,
        guidance:
          'If native addons are used, run "npm rebuild" or reinstall dependencies under the target Node.js runtime.',
        isApplicable: true
      },
      {
        stepNumber: 6,
        title: 'Capture Pre-Migration Baseline with Current Runtime',
        category: 'verification_baseline',
        description:
          'Record observable baseline test and typecheck results under your current working environment.',
        rationale:
          'Provides the baseline truth of passing checks to compare against after switching the active Node.js runtime.',
        affectedItems: ['Verification Engine'],
        requiredChecks: availableCheckIds,
        isAutomated: false,
        guidance:
          'Go to Behavioral Verification tab and click "Capture Baseline" for typecheck, test suite, and build checks.',
        isApplicable: true
      },
      {
        stepNumber: 7,
        title: 'Execute Candidate Verification with Target Node.js Runtime',
        category: 'candidate_verification',
        description:
          'Execute verification suite under target Node.js runtime and verify absence of runtime regressions.',
        rationale:
          'Validates that all application tests, build scripts, and type checks continue to pass cleanly.',
        affectedItems: ['Verification Engine'],
        requiredChecks: availableCheckIds,
        isAutomated: false,
        guidance:
          'Switch your local environment or CI runner to target Node.js version and run Candidate Verification.',
        isApplicable: true
      }
    )
  } else {
    // Standard dependency upgrade
    const pkgName = target.packageName || target.title
    const companionItems = items.filter((i) => i.category === 'peer_dependency')

    steps.push(
      {
        stepNumber: 1,
        title: 'Review Pre-Migration Compatibility & Existing Findings',
        category: 'pre_migration',
        description: `Audit existing findings for "${pkgName}" to identify any pre-existing syntax or dependency conflicts.`,
        rationale:
          'Resolving existing configuration contradictions beforehand prevents false positives during candidate verification.',
        affectedItems: ['package.json'],
        requiredChecks: [],
        isAutomated: false,
        guidance:
          'Review all high and medium severity findings in the Compatibility Findings tab before making edits.',
        isApplicable: true
      },
      {
        stepNumber: 2,
        title: 'Inspect Direct Source Import Call-Sites',
        category: 'assessment',
        description: `Review the ${directImports.length} direct import call-site(s) importing "${pkgName}".`,
        rationale:
          'Identifies which source files rely on the affected package contracts so breaking changes can be spotted.',
        affectedItems: directImports.map((i) => i.target),
        requiredChecks: availableCheckIds.filter((c) => c === 'check:typecheck'),
        isAutomated: false,
        guidance:
          'Check API usage patterns in affected source files against official release notes and breaking change guides.',
        isApplicable: directImports.length > 0
      },
      {
        stepNumber: 3,
        title: 'Align Coupled Companion & Peer Dependencies',
        category: 'assessment',
        description:
          companionItems.length > 0
            ? `Update coupled companion packages (${companionItems.map((c) => c.target).join(', ')}) simultaneously.`
            : 'No coupled companion dependencies detected for this package.',
        rationale:
          'Mismatched major versions between peer packages cause runtime symbol mismatches or build failures.',
        affectedItems: companionItems.map((i) => i.target),
        requiredChecks: availableCheckIds.filter((c) => c === 'check:typecheck'),
        isAutomated: false,
        guidance:
          companionItems.length > 0
            ? 'Ensure all coupled dependencies (such as @types/* and renderer bindings) are updated concurrently in package.json.'
            : 'No action required for this step.',
        isApplicable: companionItems.length > 0
      },
      {
        stepNumber: 4,
        title: 'Audit Downstream Local Dependents (Bounded to Depth 3)',
        category: 'assessment',
        description: `Review ${indirectDependents.length} downstream local file(s) that transitively depend on "${pkgName}".`,
        rationale:
          'Ensures that changes to exported interfaces or module contracts do not break consumers deeper in the local graph.',
        affectedItems: indirectDependents.map((i) => i.target),
        requiredChecks: availableCheckIds.filter((c) => c === 'check:test'),
        isAutomated: false,
        guidance:
          'Verify downstream component props, utility functions, and consumer modules after updating direct call-sites.',
        isApplicable: indirectDependents.length > 0
      },
      {
        stepNumber: 5,
        title: 'Capture Baseline Verification Snapshot',
        category: 'verification_baseline',
        description:
          'Run approved verification checks against the unmodernized project to capture an immutable baseline.',
        rationale:
          'Establishes the empirical ground truth of observable behavior (exit codes, output hash, durations) prior to making changes.',
        affectedItems: ['Verification Engine'],
        requiredChecks: availableCheckIds,
        isAutomated: false,
        guidance:
          'Go to the Behavioral Verification tab, select your checks (e.g. TypeScript Type Check or Test Suite), and click "Capture Baseline".',
        isApplicable: true
      },
      {
        stepNumber: 6,
        title: 'Apply Modernization Changes Externally in package.json',
        category: 'external_execution',
        description: `Update "${pkgName}" from "${target.currentVersion}" to "${target.targetVersion}" in package.json and run install.`,
        rationale:
          'Modernization Engine remains strictly read-only to prevent silent regressions or unintended project file alterations.',
        affectedItems: ['package.json', ...directImports.slice(0, 5).map((i) => i.target)],
        requiredChecks: [],
        isAutomated: false,
        guidance:
          'In your code editor, update package.json version specifiers, run your package manager install, and update source code where APIs changed.',
        isApplicable: true
      },
      {
        stepNumber: 7,
        title: 'Execute Candidate Verification & Compare Against Baseline',
        category: 'candidate_verification',
        description:
          'Execute the same verification checks against the candidate codebase and review deterministic comparison results.',
        rationale:
          'Confirms that existing observable behaviors are preserved and detects unintended regressions.',
        affectedItems: ['Verification Engine'],
        requiredChecks: availableCheckIds,
        isAutomated: false,
        guidance:
          'In the Behavioral Verification tab, run Candidate Verification and inspect the comparison verdict (PRESERVED vs REGRESSION DETECTED).',
        isApplicable: true
      }
    )
  }

  const plan: MigrationPlan = {
    id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    target,
    createdAt: Date.now(),
    frameworkType: 'general_roadmap_framework',
    completenessNotice:
      'This roadmap provides a generalized, verification-first framework. It does not claim project-specific completeness. Custom deployment steps, environment variables, database migrations, CI/CD pipeline triggers, and undocumented runtime behaviors must be evaluated independently.',
    summary: `Modernization plan for ${target.title} (${target.currentVersion} ➔ ${target.targetVersion}). Identifies ${uniqueFiles.size} local source file(s) across ${items.length} total impact point(s) (bounded scan, depth ≤ 3).`,
    riskAssessment: {
      overallRisk,
      primaryRisks,
      rationale: `Impact analysis identified ${severityBreakdown.high} high-severity risk(s), ${severityBreakdown.medium} medium risk(s), and ${directImports.length} direct import site(s) within local scan boundary.`
    },
    steps,
    verificationLinkage: {
      baselineChecksToRun: availableCheckIds,
      candidateChecksToRun: availableCheckIds,
      verificationRationale: `Recommended verification checks (${availableCheckIds.join(', ')}) provide compile-time type verification and runtime assertion evidence.`
    }
  }

  return { impact: summary, plan }
}
