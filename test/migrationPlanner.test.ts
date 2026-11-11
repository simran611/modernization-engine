import { test, describe } from 'node:test'
import * as assert from 'node:assert/strict'
import {
  parseMajorVersion,
  isMajorUpgrade,
  buildReverseGraph,
  traceDownstreamDependents,
  getSuggestedModernizationTargets,
  analyzeModernizationImpact
} from '../src/main/services/migrationPlanner.ts'
import type {
  DependencyInventory,
  ProjectSummary,
  VerificationCheck,
  ModernizationTarget
} from '../src/preload/index.d'

describe('Milestone 4: Modernization Impact Analysis & Migration Planning', () => {
  const mockChecks: VerificationCheck[] = [
    {
      id: 'check:typecheck',
      name: 'TypeScript Type Check',
      description: 'Run tsc',
      type: 'typecheck',
      commandDisplay: 'npx tsc --noEmit',
      executable: 'npx',
      args: ['tsc', '--noEmit'],
      expectedResult: 'exit code 0',
      timeoutMs: 45000,
      requiresApproval: true,
      safetyNotes: 'safe',
      isAvailable: true
    },
    {
      id: 'check:test',
      name: 'Project Test Suite',
      description: 'Run tests',
      type: 'test',
      commandDisplay: 'npm test',
      executable: 'npm',
      args: ['test'],
      expectedResult: 'exit code 0',
      timeoutMs: 60000,
      requiresApproval: true,
      safetyNotes: 'safe',
      isAvailable: true
    }
  ]

  const mockProject: ProjectSummary = {
    name: 'test-app',
    path: '/mock/test-app',
    projectType: 'Node.js (TypeScript)',
    framework: 'React',
    packageManager: 'npm',
    languages: [{ language: 'TypeScript', extension: '.tsx', fileCount: 5, percentage: 100 }],
    configFiles: ['package.json', 'tsconfig.json'],
    hasTests: true,
    testDetails: { hasTestScript: true, testFilesCount: 2, framework: 'vitest' },
    scanStats: { totalFilesScanned: 5, totalDirectoriesScanned: 2, scanTruncated: false }
  }

  describe('Version Parsing & Upgrade Severity', () => {
    test('parseMajorVersion parses major integers from semantic ranges', () => {
      assert.strictEqual(parseMajorVersion('^18.2.0'), 18)
      assert.strictEqual(parseMajorVersion('~16.8.0'), 16)
      assert.strictEqual(parseMajorVersion('>=20.0.0'), 20)
      assert.strictEqual(parseMajorVersion('v22.1.0'), 22)
      assert.strictEqual(parseMajorVersion(''), null)
    })

    test('isMajorUpgrade detects major version boundary crossings', () => {
      assert.strictEqual(isMajorUpgrade('^18.2.0', '^19.0.0'), true)
      assert.strictEqual(isMajorUpgrade('18.2.0', '18.3.0'), false)
      assert.strictEqual(isMajorUpgrade('18.3.0', '18.3.1'), false)
      assert.strictEqual(isMajorUpgrade('>=18.0.0', '22.0.0'), true)
    })
  })

  describe('Dependency Graph & Downstream Dependents', () => {
    test('buildReverseGraph reverses import relationships faithfully', () => {
      const graph = {
        'src/App.tsx': ['src/components/Header.tsx', 'src/components/Button.tsx'],
        'src/components/Header.tsx': ['src/components/Button.tsx']
      }

      const reverse = buildReverseGraph(graph)
      assert.ok(reverse.has('src/components/Button.tsx'))
      const buttonDependents = reverse.get('src/components/Button.tsx')!
      assert.ok(buttonDependents.has('src/App.tsx'))
      assert.ok(buttonDependents.has('src/components/Header.tsx'))
    })

    test('traceDownstreamDependents traverses transitive local dependency chains', () => {
      const reverseGraph = new Map<string, Set<string>>([
        ['src/components/Button.tsx', new Set(['src/components/Header.tsx'])],
        ['src/components/Header.tsx', new Set(['src/App.tsx'])],
        ['src/App.tsx', new Set(['src/main.tsx'])]
      ])

      const direct = ['src/components/Button.tsx']
      const { results: downstream, hasDeeperNodesOmitted } = traceDownstreamDependents(
        direct,
        reverseGraph,
        'react',
        3
      )

      assert.strictEqual(downstream.length, 3)
      assert.strictEqual(hasDeeperNodesOmitted, false)
      assert.strictEqual(downstream[0].file, 'src/components/Header.tsx')
      assert.strictEqual(downstream[0].depth, 1)
      assert.deepStrictEqual(downstream[0].chain, [
        'react',
        'src/components/Button.tsx',
        'src/components/Header.tsx'
      ])

      assert.strictEqual(downstream[1].file, 'src/App.tsx')
      assert.strictEqual(downstream[1].depth, 2)

      assert.strictEqual(downstream[2].file, 'src/main.tsx')
      assert.strictEqual(downstream[2].depth, 3)
    })

    test('enforces depth-3 boundary and flags omitted deeper nodes', () => {
      // 4-level chain: Root -> A (depth 0) -> B (depth 1) -> C (depth 2) -> D (depth 3) -> E (depth 4)
      const reverseGraph = new Map<string, Set<string>>([
        ['src/A.ts', new Set(['src/B.ts'])],
        ['src/B.ts', new Set(['src/C.ts'])],
        ['src/C.ts', new Set(['src/D.ts'])],
        ['src/D.ts', new Set(['src/E.ts'])]
      ])

      // Bounded to depth 3
      const bounded = traceDownstreamDependents(['src/A.ts'], reverseGraph, 'my-pkg', 3)
      assert.strictEqual(bounded.results.length, 3) // B (depth 1), C (depth 2), D (depth 3)
      assert.ok(bounded.results.some((r) => r.file === 'src/D.ts' && r.depth === 3))
      assert.ok(!bounded.results.some((r) => r.file === 'src/E.ts'))
      assert.strictEqual(bounded.hasDeeperNodesOmitted, true)

      // Unbounded or depth 4 permits E
      const deep = traceDownstreamDependents(['src/A.ts'], reverseGraph, 'my-pkg', 4)
      assert.strictEqual(deep.results.length, 4)
      assert.ok(deep.results.some((r) => r.file === 'src/E.ts' && r.depth === 4))
      assert.strictEqual(deep.hasDeeperNodesOmitted, false)
    })

    test('handles branching dependency graphs with multiple fan-outs', () => {
      // A -> B and A -> C; B -> D, C -> E
      const reverseGraph = new Map<string, Set<string>>([
        ['src/A.ts', new Set(['src/B.ts', 'src/C.ts'])],
        ['src/B.ts', new Set(['src/D.ts'])],
        ['src/C.ts', new Set(['src/E.ts'])]
      ])

      const { results, hasDeeperNodesOmitted } = traceDownstreamDependents(
        ['src/A.ts'],
        reverseGraph,
        'pkg',
        3
      )
      assert.strictEqual(results.length, 4)
      assert.strictEqual(hasDeeperNodesOmitted, false)

      const files = results.map((r) => r.file)
      assert.ok(files.includes('src/B.ts'))
      assert.ok(files.includes('src/C.ts'))
      assert.ok(files.includes('src/D.ts'))
      assert.ok(files.includes('src/E.ts'))

      const dNode = results.find((r) => r.file === 'src/D.ts')!
      assert.strictEqual(dNode.depth, 2)
      assert.deepStrictEqual(dNode.chain, ['pkg', 'src/A.ts', 'src/B.ts', 'src/D.ts'])
    })

    test('deduplicates diamond dependency patterns cleanly', () => {
      // Diamond: A -> B and A -> C; both B and C import D
      const reverseGraph = new Map<string, Set<string>>([
        ['src/A.ts', new Set(['src/B.ts', 'src/C.ts'])],
        ['src/B.ts', new Set(['src/D.ts'])],
        ['src/C.ts', new Set(['src/D.ts'])]
      ])

      const { results } = traceDownstreamDependents(['src/A.ts'], reverseGraph, 'pkg', 3)
      assert.strictEqual(results.length, 3) // B, C, D (D should appear only once!)

      const dMatches = results.filter((r) => r.file === 'src/D.ts')
      assert.strictEqual(dMatches.length, 1)
      assert.strictEqual(dMatches[0].depth, 2)
    })

    test('handles circular import cycles without infinite loops', () => {
      // Cycle: A -> B -> C -> A
      const reverseGraph = new Map<string, Set<string>>([
        ['src/A.ts', new Set(['src/B.ts'])],
        ['src/B.ts', new Set(['src/C.ts'])],
        ['src/C.ts', new Set(['src/A.ts', 'src/D.ts'])]
      ])

      const { results } = traceDownstreamDependents(['src/A.ts'], reverseGraph, 'pkg', 3)
      // Visited order: A (direct), B (depth 1), C (depth 2), D (depth 3). A is skipped in cycle.
      assert.strictEqual(results.length, 3) // B, C, D
      const files = results.map((r) => r.file)
      assert.deepStrictEqual(files, ['src/B.ts', 'src/C.ts', 'src/D.ts'])
    })

    test('handles multiple direct roots and cross-cutting paths', () => {
      // Direct: A and X. A -> B -> Z, X -> Y -> Z
      const reverseGraph = new Map<string, Set<string>>([
        ['src/A.ts', new Set(['src/B.ts'])],
        ['src/X.ts', new Set(['src/Y.ts'])],
        ['src/B.ts', new Set(['src/Z.ts'])],
        ['src/Y.ts', new Set(['src/Z.ts'])]
      ])

      const { results } = traceDownstreamDependents(
        ['src/A.ts', 'src/X.ts'],
        reverseGraph,
        'pkg',
        3
      )
      assert.strictEqual(results.length, 3) // B, Y, Z (Z visited once)
      const zMatches = results.filter((r) => r.file === 'src/Z.ts')
      assert.strictEqual(zMatches.length, 1)
    })
  })

  describe('Suggested Modernization Targets', () => {
    test('suggests React, TypeScript, and Node targets when present', () => {
      const inventory: DependencyInventory = {
        declaredDependencies: [
          { name: 'react', version: '^18.2.0', category: 'dependency' },
          { name: 'typescript', version: '^5.0.0', category: 'devDependency' }
        ],
        engines: { node: '>=18.0.0' },
        lockfileType: 'npm',
        moduleType: 'module',
        externalImports: [],
        unresolvedImports: [],
        cyclicImports: [],
        importedBuiltins: [],
        stats: {
          totalFilesParsed: 5,
          totalImportStatements: 5,
          totalExternalPackages: 2,
          totalDeclaredDeps: 2
        }
      }

      const targets = getSuggestedModernizationTargets(mockProject, inventory)
      assert.ok(targets.some((t) => t.packageName === 'react' && t.targetVersion.includes('19')))
      assert.ok(targets.some((t) => t.packageName === 'typescript'))
      assert.ok(targets.some((t) => t.type === 'runtime_upgrade'))
    })
  })

  describe('Impact Analysis for Dependency Upgrades', () => {
    const mockInventory: DependencyInventory = {
      declaredDependencies: [
        { name: 'react', version: '^18.2.0', category: 'dependency' },
        { name: 'react-dom', version: '^18.2.0', category: 'dependency' },
        { name: '@types/react', version: '^18.2.0', category: 'devDependency' }
      ],
      engines: { node: '>=18.0.0' },
      lockfileType: 'npm',
      moduleType: 'module',
      externalImports: [
        {
          packageName: 'react',
          importedBy: [
            { file: 'src/components/Button.tsx', line: 1 },
            { file: 'src/components/Form.tsx', line: 2 }
          ],
          isDeclared: true,
          declarationCategory: 'dependency'
        }
      ],
      unresolvedImports: [],
      cyclicImports: [],
      importedBuiltins: [],
      localGraph: {
        'src/App.tsx': ['src/components/Button.tsx', 'src/components/Form.tsx']
      },
      stats: {
        totalFilesParsed: 5,
        totalImportStatements: 10,
        totalExternalPackages: 1,
        totalDeclaredDeps: 3
      }
    }

    test('analyzes direct imports and downstream local dependents', () => {
      const target: ModernizationTarget = {
        id: 'target:react-19',
        type: 'dependency_upgrade',
        title: 'Upgrade React to v19',
        description: 'Upgrade React',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^19.0.0'
      }

      const { impact, plan } = analyzeModernizationImpact(
        mockInventory,
        mockProject,
        target,
        mockChecks
      )

      // Manifest declaration
      const manifestItem = impact.items.find((i) => i.category === 'manifest_declaration')
      assert.ok(manifestItem)
      assert.strictEqual(manifestItem.severity, 'medium') // Major upgrade manifest risk is medium
      assert.strictEqual(manifestItem.confidence, 'confirmed')

      // Direct source imports (major upgrade without known breaking rule is classified as medium risk, awaiting typecheck verification)
      const directImports = impact.items.filter((i) => i.category === 'direct_import')
      assert.strictEqual(directImports.length, 2)
      assert.ok(directImports.some((d) => d.target === 'src/components/Button.tsx' && d.line === 1))
      assert.ok(directImports.some((d) => d.target === 'src/components/Form.tsx' && d.line === 2))
      assert.strictEqual(directImports[0].severity, 'medium')

      // Downstream indirect dependent
      const indirectDependents = impact.items.filter((i) => i.category === 'indirect_dependent')
      assert.strictEqual(indirectDependents.length, 1)
      assert.strictEqual(indirectDependents[0].target, 'src/App.tsx')
      assert.strictEqual(indirectDependents[0].depth, 1)

      // Coupled companion peer dependencies (react-dom and @types/react must align)
      const companionItems = impact.items.filter((i) => i.category === 'peer_dependency')
      assert.ok(companionItems.length >= 2)
      assert.ok(companionItems.some((c) => c.evidence.includes('react-dom')))
      assert.strictEqual(companionItems[0].severity, 'high')

      // Metrics & Coverage Scope
      assert.strictEqual(impact.totalAffectedFiles, 3) // Button, Form, App
      assert.ok(impact.severityBreakdown.high > 0)
      assert.ok(impact.confidenceBreakdown.confirmed > 0)
      assert.strictEqual(impact.coverageScope.maxDepth, 3)
      assert.strictEqual(impact.coverageScope.traversalBounded, true)
      assert.ok(impact.coverageScope.disclaimer.includes('depth 3'))

      // Migration Plan Framework
      assert.strictEqual(plan.frameworkType, 'general_roadmap_framework')
      assert.ok(plan.completenessNotice.includes('does not claim project-specific completeness'))
      assert.strictEqual(plan.steps.length, 7)
      assert.strictEqual(plan.steps[0].category, 'pre_migration')
      assert.strictEqual(plan.steps[4].category, 'verification_baseline')
      assert.strictEqual(plan.steps[5].category, 'external_execution')
      assert.strictEqual(plan.steps[6].category, 'candidate_verification')
      assert.ok(plan.verificationLinkage.baselineChecksToRun.includes('check:typecheck'))
    })

    test('reworks severity for minor/patch upgrades to LOW risk under semver', () => {
      const minorTarget: ModernizationTarget = {
        id: 'target:react-minor',
        type: 'dependency_upgrade',
        title: 'Upgrade React Minor Version',
        description: 'Minor upgrade',
        packageName: 'react',
        currentVersion: '^18.2.0',
        targetVersion: '^18.3.1'
      }

      const { impact } = analyzeModernizationImpact(
        mockInventory,
        mockProject,
        minorTarget,
        mockChecks
      )

      const directImports = impact.items.filter((i) => i.category === 'direct_import')
      assert.strictEqual(directImports.length, 2)
      // Under semver backwards compatibility, minor/patch upgrades have low migration risk
      assert.strictEqual(directImports[0].severity, 'low')
      assert.ok(directImports[0].explanation.includes('Semantic Versioning'))

      const manifestItem = impact.items.find((i) => i.category === 'manifest_declaration')
      assert.strictEqual(manifestItem?.severity, 'low')
    })

    test('handles undeclared dependency target gracefully with unverified status', () => {
      const target: ModernizationTarget = {
        id: 'target:undeclared-pkg',
        type: 'dependency_upgrade',
        title: 'Upgrade Nonexistent Package',
        description: 'Testing undeclared package',
        packageName: 'nonexistent-package',
        currentVersion: '1.0.0',
        targetVersion: '2.0.0'
      }

      const { impact } = analyzeModernizationImpact(mockInventory, mockProject, target, mockChecks)
      const undeclaredItem = impact.items.find((i) => i.id.includes('undeclared'))
      assert.ok(undeclaredItem)
      assert.strictEqual(undeclaredItem.confidence, 'unverified')
      assert.strictEqual(impact.directImportCount, 0)
    })

    test('handles declared package with zero source imports cleanly', () => {
      const inventoryWithUnused: DependencyInventory = {
        ...mockInventory,
        declaredDependencies: [{ name: 'unused-lib', version: '^1.0.0', category: 'dependency' }],
        externalImports: []
      }

      const target: ModernizationTarget = {
        id: 'target:unused',
        type: 'dependency_upgrade',
        title: 'Upgrade Unused Lib',
        description: 'Upgrade',
        packageName: 'unused-lib',
        currentVersion: '^1.0.0',
        targetVersion: '^1.1.0'
      }

      const { impact } = analyzeModernizationImpact(
        inventoryWithUnused,
        mockProject,
        target,
        mockChecks
      )
      assert.strictEqual(impact.directImportCount, 0)
      assert.strictEqual(impact.indirectDependentCount, 0)
      assert.strictEqual(impact.totalAffectedFiles, 0)
    })
  })

  describe('Impact Analysis for Node.js Runtime Upgrade', () => {
    test('analyzes Node.js runtime migration constraints and flags deprecated built-ins', () => {
      const runtimeInventory: DependencyInventory = {
        declaredDependencies: [],
        engines: { node: '18.x' },
        lockfileType: 'npm',
        moduleType: 'module',
        externalImports: [],
        unresolvedImports: [],
        cyclicImports: [],
        importedBuiltins: [
          { name: 'punycode', count: 2, files: ['src/legacy/urlParser.ts'] },
          { name: 'fs', count: 10, files: ['src/fileHelper.ts'] }
        ],
        stats: {
          totalFilesParsed: 5,
          totalImportStatements: 12,
          totalExternalPackages: 0,
          totalDeclaredDeps: 0
        }
      }

      const target: ModernizationTarget = {
        id: 'target:node-22',
        type: 'runtime_upgrade',
        title: 'Upgrade to Node.js 22',
        description: 'Runtime upgrade',
        currentVersion: '18.x',
        targetVersion: '22.0.0'
      }

      const { impact, plan } = analyzeModernizationImpact(
        runtimeInventory,
        mockProject,
        target,
        mockChecks
      )

      // Engine requirement item
      const engineItem = impact.items.find((i) => i.category === 'engine_requirement')
      assert.ok(engineItem)
      assert.strictEqual(engineItem.severity, 'high')
      assert.ok(engineItem.evidence.includes('18.x'))

      // Deprecated built-in module item
      const punycodeItem = impact.items.find((i) => i.id.includes('punycode'))
      assert.ok(punycodeItem)
      assert.strictEqual(punycodeItem.severity, 'high')
      assert.ok(punycodeItem.explanation.includes('deprecated'))

      // Migration plan verification linkage
      assert.ok(plan.verificationLinkage.baselineChecksToRun.length > 0)
    })
  })

  describe('Impact Analysis for Package Replacement', () => {
    test('analyzes package replacement target such as moment -> date-fns', () => {
      const inventoryWithMoment: DependencyInventory = {
        declaredDependencies: [{ name: 'moment', version: '^2.29.4', category: 'dependency' }],
        engines: {},
        lockfileType: 'npm',
        moduleType: 'module',
        externalImports: [
          {
            packageName: 'moment',
            importedBy: [{ file: 'src/utils/dateFormatter.ts', line: 5 }],
            isDeclared: true,
            declarationCategory: 'dependency'
          }
        ],
        unresolvedImports: [],
        cyclicImports: [],
        importedBuiltins: [],
        stats: {
          totalFilesParsed: 2,
          totalImportStatements: 3,
          totalExternalPackages: 1,
          totalDeclaredDeps: 1
        }
      }

      const target: ModernizationTarget = {
        id: 'target:replace-moment',
        type: 'package_replacement',
        title: 'Replace Moment.js with date-fns',
        description: 'Package replacement',
        packageName: 'moment',
        replacementPackage: 'date-fns',
        currentVersion: '^2.29.4',
        targetVersion: '^4.0.0'
      }

      const { impact, plan } = analyzeModernizationImpact(
        inventoryWithMoment,
        mockProject,
        target,
        mockChecks
      )

      assert.strictEqual(impact.directImportCount, 1)
      const directItem = impact.items.find((i) => i.category === 'direct_import')
      assert.ok(directItem)
      assert.strictEqual(directItem.target, 'src/utils/dateFormatter.ts')
      assert.strictEqual(directItem.line, 5)
      // Package replacement has high migration risk across all direct call sites due to API differences
      assert.strictEqual(directItem.severity, 'high')
      assert.strictEqual(directItem.confidence, 'confirmed')
      assert.strictEqual(
        directItem.reason,
        'Cross-package library replacement call-site (mandatory API rewrite)'
      )

      // Manifest item models replacement (remove moment, add date-fns)
      const manifestItem = impact.items.find((i) => i.category === 'manifest_declaration')
      assert.ok(manifestItem)
      assert.strictEqual(manifestItem.severity, 'high')
      assert.ok(manifestItem.evidence.includes('Remove: "moment"'))
      assert.ok(manifestItem.evidence.includes('Add: "date-fns"'))

      // Migration plan steps are specifically tailored to library replacement
      assert.strictEqual(plan.frameworkType, 'general_roadmap_framework')
      assert.strictEqual(plan.steps.length, 7)
      assert.ok(plan.steps[1].title.includes('Audit API Discrepancies'))
      assert.ok(plan.steps[2].title.includes('Install date-fns & Remove moment'))
      assert.ok(plan.steps[3].title.includes('Refactor Direct Call-Site Code to date-fns APIs'))

      const execStep = plan.steps.find((s) => s.category === 'external_execution')
      assert.ok(execStep)
      assert.ok(execStep.description.includes('date-fns'))
    })
  })
})
