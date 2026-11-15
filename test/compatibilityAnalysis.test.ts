import test from 'node:test'
import assert from 'node:assert'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  buildDependencyInventory,
  extractImportsFromSource,
  resolveRelativeImport,
  detectCyclicImports
} from '../src/main/services/dependencyScanner.ts'
import {
  evaluateCompatibilityRules,
  checkSemverRange
} from '../src/main/services/compatibilityRules.ts'
import { inspectProject } from '../src/main/services/projectScanner.ts'

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mod-engine-m2-test-'))
}

function cleanupTempDir(dirPath: string): void {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true })
  } catch {
    // Ignore cleanup errors
  }
}

test('extractImportsFromSource: correctly parses various import styles and ignores comments', () => {
  const code = `
    // import commented from 'commented-line'
    /*
      import blockCommented from 'block-commented'
    */
    import React, { useState } from 'react';
    import {
      helperA,
      helperB
    } from './utils/helpers';
    import type { SomeType } from './types';
    import * as namespacePkg from 'namespace-pkg';
    const path = require('node:path');
    const dynamicModule = import('dynamic-pkg');
    export { Component } from './components/Button';
  `

  const imports = extractImportsFromSource(code)
  const specifiers = imports.map((i) => i.specifier)

  assert.ok(specifiers.includes('react'))
  assert.ok(specifiers.includes('./utils/helpers'))
  assert.ok(specifiers.includes('./types'))
  assert.ok(specifiers.includes('namespace-pkg'))
  assert.ok(specifiers.includes('node:path'))
  assert.ok(specifiers.includes('dynamic-pkg'))
  assert.ok(specifiers.includes('./components/Button'))
  assert.ok(!specifiers.includes('commented-line'))
  assert.ok(!specifiers.includes('block-commented'))

  // Check line number tracking
  const helpersImport = imports.find((i) => i.specifier === './utils/helpers')
  assert.ok(helpersImport && helpersImport.lineNumber >= 6)
})

test('resolveRelativeImport: resolves files with extensions and directory index files', () => {
  const fileSet = new Set([
    'src/index.ts',
    'src/utils/helpers.ts',
    'src/components/Button/index.tsx',
    'src/data.json'
  ])

  // Resolve with extension
  assert.strictEqual(
    resolveRelativeImport('src/index.ts', './utils/helpers', fileSet),
    'src/utils/helpers.ts'
  )

  // Resolve directory index
  assert.strictEqual(
    resolveRelativeImport('src/index.ts', './components/Button', fileSet),
    'src/components/Button/index.tsx'
  )

  // Resolve JSON
  assert.strictEqual(resolveRelativeImport('src/index.ts', './data', fileSet), 'src/data.json')

  // Unresolvable import
  assert.strictEqual(resolveRelativeImport('src/index.ts', './missing-file', fileSet), null)
})

test('detectCyclicImports: detects circular dependencies between local files', () => {
  const adjacency = new Map<string, Set<string>>()
  adjacency.set('src/a.ts', new Set(['src/b.ts']))
  adjacency.set('src/b.ts', new Set(['src/c.ts']))
  adjacency.set('src/c.ts', new Set(['src/a.ts'])) // cycle: a -> b -> c -> a
  adjacency.set('src/d.ts', new Set(['src/e.ts'])) // non-cycle

  const cycles = detectCyclicImports(adjacency)
  assert.strictEqual(cycles.length, 1)
  assert.ok(cycles[0].includes('src/a.ts'))
  assert.ok(cycles[0].includes('src/b.ts'))
  assert.ok(cycles[0].includes('src/c.ts'))
})

test('checkSemverRange: evaluates semver clauses deterministically', () => {
  // Compatible cases
  assert.strictEqual(checkSemverRange('20.0.0', '>=18.0.0'), true)
  assert.strictEqual(checkSemverRange('20.5.1', '^20.0.0'), true)
  assert.strictEqual(checkSemverRange('22.0.0', '18.x || 20.x || 22.x'), true)
  assert.strictEqual(checkSemverRange('20.0.0', '*'), true)
  assert.strictEqual(checkSemverRange('20.0.0', '>=18 <21'), true)

  // Incompatible cases
  assert.strictEqual(checkSemverRange('20.0.0', '<18.0.0'), false)
  assert.strictEqual(checkSemverRange('20.0.0', '>=14 <18'), false)
  assert.strictEqual(checkSemverRange('22.0.0', '^20.0.0'), false)
  assert.strictEqual(checkSemverRange('16.0.0', '>=18.0.0'), false)
})

test('buildDependencyInventory: handles valid and malformed package manifests gracefully', async () => {
  const dir = createTempDir()
  try {
    // Malformed package.json
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "bad-json", trailing: ')

    const inventory = await buildDependencyInventory(dir, [])
    assert.strictEqual(inventory.declaredDependencies.length, 0)
    assert.strictEqual(inventory.moduleType, 'unspecified')
    assert.strictEqual(inventory.lockfileType, 'none')
  } finally {
    cleanupTempDir(dir)
  }
})

test('buildDependencyInventory: extracts dependency categories, lockfile, and engines', async () => {
  const dir = createTempDir()
  try {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'inventory-test',
        type: 'module',
        engines: { node: '>=20.0.0' },
        dependencies: { express: '^4.19.0' },
        devDependencies: { typescript: '^5.0.0' },
        peerDependencies: { react: '^19.0.0' },
        optionalDependencies: { fsevents: '^2.3.2' }
      })
    )

    fs.writeFileSync(path.join(dir, 'yarn.lock'), '')

    const inventory = await buildDependencyInventory(dir, ['package.json', 'yarn.lock'])

    assert.strictEqual(inventory.moduleType, 'module')
    assert.strictEqual(inventory.lockfileType, 'yarn')
    assert.strictEqual(inventory.engines.node, '>=20.0.0')

    const names = inventory.declaredDependencies.map((d) => d.name)
    assert.ok(names.includes('express'))
    assert.ok(names.includes('typescript'))
    assert.ok(names.includes('react'))
    assert.ok(names.includes('fsevents'))

    const expressDep = inventory.declaredDependencies.find((d) => d.name === 'express')
    assert.strictEqual(expressDep?.category, 'dependency')

    const tsDep = inventory.declaredDependencies.find((d) => d.name === 'typescript')
    assert.strictEqual(tsDep?.category, 'devDependency')
  } finally {
    cleanupTempDir(dir)
  }
})

test('compatibilityRules: flags confirmed Node.js engine conflict', () => {
  const mockInventory = {
    declaredDependencies: [],
    engines: { node: '>=14.0.0 <18.0.0' },
    lockfileType: 'npm' as const,
    moduleType: 'commonjs' as const,
    externalImports: [],
    unresolvedImports: [],
    cyclicImports: [],
    importedBuiltins: [],
    stats: {
      totalFilesParsed: 0,
      totalImportStatements: 0,
      totalExternalPackages: 0,
      totalDeclaredDeps: 0
    }
  }

  const report = evaluateCompatibilityRules(mockInventory, { targetNodeVersion: '20.0.0' })

  const conflict = report.findings.find((f) => f.ruleId === 'NODE_ENGINE_CONFLICT')
  assert.ok(conflict)
  assert.strictEqual(conflict.severity, 'error')
  assert.strictEqual(conflict.confidence, 'confirmed')
  assert.ok(conflict.evidence.includes('20.0.0'))
})

test('compatibilityRules: flags undeclared packages and devDependencies in production', () => {
  const mockInventory = {
    declaredDependencies: [
      { name: 'typescript', version: '^5.0.0', category: 'devDependency' as const }
    ],
    engines: {},
    lockfileType: 'npm' as const,
    moduleType: 'commonjs' as const,
    externalImports: [
      {
        packageName: 'lodash',
        importedBy: [{ file: 'src/index.ts', line: 5 }],
        isDeclared: false
      },
      {
        packageName: 'typescript',
        importedBy: [{ file: 'src/compiler.ts', line: 12 }],
        isDeclared: true,
        declarationCategory: 'devDependency' as const
      }
    ],
    unresolvedImports: [],
    cyclicImports: [],
    importedBuiltins: [],
    stats: {
      totalFilesParsed: 2,
      totalImportStatements: 2,
      totalExternalPackages: 2,
      totalDeclaredDeps: 1
    }
  }

  const report = evaluateCompatibilityRules(mockInventory, { targetNodeVersion: '20.0.0' })

  // Undeclared lodash
  const undeclared = report.findings.find(
    (f) => f.ruleId === 'UNDECLARED_DEPENDENCY' && f.evidence.includes('lodash')
  )
  assert.ok(undeclared)
  assert.strictEqual(undeclared.severity, 'error')
  assert.strictEqual(undeclared.confidence, 'confirmed')

  // Dev dependency in production
  const devInProd = report.findings.find((f) => f.ruleId === 'DEV_DEPENDENCY_IN_PRODUCTION')
  assert.ok(devInProd)
  assert.strictEqual(devInProd.severity, 'warning')
  assert.strictEqual(devInProd.confidence, 'confirmed')
})

test('compatibilityRules: distinguishes confirmed, potential, and unverified findings', () => {
  const mockInventory = {
    declaredDependencies: [
      { name: 'peer-tool', version: '^1.0.0', category: 'peerDependency' as const }
    ],
    engines: {},
    lockfileType: 'npm' as const,
    moduleType: 'commonjs' as const,
    externalImports: [],
    unresolvedImports: [{ file: 'src/broken.ts', line: 2, specifier: './nowhere' }],
    cyclicImports: [['src/x.ts', 'src/y.ts', 'src/x.ts']],
    importedBuiltins: [{ name: 'punycode', count: 1, files: ['src/net.ts'] }],
    stats: {
      totalFilesParsed: 3,
      totalImportStatements: 3,
      totalExternalPackages: 0,
      totalDeclaredDeps: 1
    }
  }

  const report = evaluateCompatibilityRules(mockInventory, { targetNodeVersion: '22.0.0' })

  // Confirmed: Unresolved import & deprecated punycode in Node 22
  const unresolved = report.findings.find((f) => f.ruleId === 'UNRESOLVED_LOCAL_IMPORT')
  assert.strictEqual(unresolved?.confidence, 'confirmed')
  assert.strictEqual(unresolved?.severity, 'error')

  const deprecated = report.findings.find((f) => f.ruleId === 'DEPRECATED_BUILTIN_MODULE')
  assert.strictEqual(deprecated?.confidence, 'confirmed')

  // Potential: Circular imports
  const cyclic = report.findings.find((f) => f.ruleId === 'CYCLIC_DEPENDENCY')
  assert.strictEqual(cyclic?.confidence, 'potential')

  // Unverified: Peer dependencies
  const unverified = report.findings.find((f) => f.ruleId === 'UNVERIFIED_PEER_DEPENDENCY')
  assert.strictEqual(unverified?.confidence, 'unverified')
  assert.strictEqual(unverified?.severity, 'info')

  assert.ok(report.summary.confirmedCount >= 2)
  assert.ok(report.summary.potentialCount >= 1)
  assert.ok(report.summary.unverifiedCount >= 1)
})

test('inspectProject: end-to-end integration produces full summary with compatibilityReport', async () => {
  const dir = createTempDir()
  try {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'full-integration-test',
        dependencies: { axios: '^1.6.0' },
        devDependencies: { typescript: '^5.3.0' }
      })
    )
    fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}')
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{}')

    const srcDir = path.join(dir, 'src')
    fs.mkdirSync(srcDir)
    fs.writeFileSync(
      path.join(srcDir, 'index.ts'),
      `
      import axios from 'axios';
      import { helper } from './helper';
      export const run = () => helper();
    `
    )
    fs.writeFileSync(
      path.join(srcDir, 'helper.ts'),
      `
      export const helper = () => 'ok';
    `
    )

    const summary = await inspectProject(dir, { targetNodeVersion: '20.0.0' })

    assert.strictEqual(summary.name, 'full-integration-test')
    assert.strictEqual(summary.projectType, 'Node.js (TypeScript)')
    assert.ok(summary.compatibilityReport)
    assert.strictEqual(summary.compatibilityReport.targetNodeVersion, '20.0.0')
    assert.strictEqual(summary.compatibilityReport.inventory.declaredDependencies.length, 2)
    assert.strictEqual(summary.compatibilityReport.inventory.unresolvedImports.length, 0)
    assert.strictEqual(summary.compatibilityReport.inventory.cyclicImports.length, 0)
  } finally {
    cleanupTempDir(dir)
  }
})
