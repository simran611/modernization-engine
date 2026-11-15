import * as fs from 'fs'
import * as path from 'path'
import type { DeclaredDependency, DependencyInventory } from '../../preload/index.d'

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])

const CANDIDATE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']

const NODE_BUILTINS = new Set([
  'assert',
  'assert/strict',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'dns/promises',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'inspector',
  'inspector/promises',
  'module',
  'net',
  'os',
  'path',
  'path/posix',
  'path/win32',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'readline/promises',
  'repl',
  'stream',
  'stream/consumers',
  'stream/promises',
  'stream/web',
  'string_decoder',
  'sys',
  'timers',
  'timers/promises',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'util/types',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib'
])

export interface RawImport {
  specifier: string
  lineNumber: number
}

/**
 * Statically extracts import and require specifiers from source code while preserving line numbers.
 * Comments are stripped while maintaining newline integrity.
 */
export function extractImportsFromSource(source: string): RawImport[] {
  // Strip block comments while maintaining line positions
  const cleaned = source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\r\n]/g, ' '))
    .replace(/\/\/[^\r\n]*/g, (m) => ' '.repeat(m.length))

  const results: RawImport[] = []

  // Regex matching: import ... from 'spec' | import 'spec' | export ... from 'spec'
  const importExportRegex =
    /(?:^|[\r\n;\s])(?:import|export)(?:[\s]+(?:type\s+)?(?:[\s\S]*?from\s+)?|[\s]+)['"]([^'"\r\n]+)['"]/g
  const requireRegex = /\brequire\s*\(\s*['"]([^'"\r\n]+)['"]\s*\)/g
  const dynamicImportRegex = /\bimport\s*\(\s*['"]([^'"\r\n]+)['"]\s*\)/g

  let match: RegExpExecArray | null

  while ((match = importExportRegex.exec(cleaned)) !== null) {
    const charIndex = match.index
    const lineNumber = cleaned.slice(0, charIndex).split('\n').length
    results.push({ specifier: match[1], lineNumber })
  }

  while ((match = requireRegex.exec(cleaned)) !== null) {
    const charIndex = match.index
    const lineNumber = cleaned.slice(0, charIndex).split('\n').length
    results.push({ specifier: match[1], lineNumber })
  }

  while ((match = dynamicImportRegex.exec(cleaned)) !== null) {
    const charIndex = match.index
    const lineNumber = cleaned.slice(0, charIndex).split('\n').length
    results.push({ specifier: match[1], lineNumber })
  }

  return results
}

/**
 * Extracts the root package name from an external specifier.
 * E.g., "@scope/pkg/subpath" -> "@scope/pkg", "lodash/get" -> "lodash".
 */
export function extractRootPackageName(specifier: string): string {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/')
    return parts.slice(0, 2).join('/')
  }
  return specifier.split('/')[0]
}

/**
 * Checks whether a specifier represents a Node built-in module.
 */
export function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith('node:')) {
    return true
  }
  return NODE_BUILTINS.has(specifier)
}

/**
 * Resolves a relative import specifier against a set of scanned project files.
 */
export function resolveRelativeImport(
  fromFile: string,
  specifier: string,
  allFilesSet: Set<string>
): string | null {
  const fromDir = path.dirname(fromFile)
  const normalizedCandidate = path.normalize(path.join(fromDir, specifier)).replace(/\\/g, '/')

  // 1. Direct file match (e.g. if extension was provided in import)
  if (allFilesSet.has(normalizedCandidate)) {
    return normalizedCandidate
  }

  // 2. Try candidate extensions
  for (const ext of CANDIDATE_EXTENSIONS) {
    const withExt = `${normalizedCandidate}${ext}`
    if (allFilesSet.has(withExt)) {
      return withExt
    }
  }

  // 3. Try directory index files
  for (const ext of CANDIDATE_EXTENSIONS) {
    const withIndex = `${normalizedCandidate}/index${ext}`
    if (allFilesSet.has(withIndex)) {
      return withIndex
    }
  }

  return null
}

/**
 * Detects circular import cycles among local files using Depth-First Search.
 */
export function detectCyclicImports(localAdjacency: Map<string, Set<string>>): string[][] {
  const visited = new Set<string>()
  const recursionStack: string[] = []
  const onStack = new Set<string>()
  const detectedCycles: string[][] = []
  const cycleKeys = new Set<string>()

  function dfs(node: string): void {
    visited.add(node)
    recursionStack.push(node)
    onStack.add(node)

    const neighbors = localAdjacency.get(node)
    if (neighbors) {
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          dfs(neighbor)
        } else if (onStack.has(neighbor)) {
          // Found cycle: slice from neighbor to end of stack
          const startIndex = recursionStack.indexOf(neighbor)
          if (startIndex !== -1) {
            const cycle = recursionStack.slice(startIndex)
            cycle.push(neighbor) // Close cycle for clarity

            // Normalize cycle key to avoid duplicate reports (e.g. A->B->A vs B->A->B)
            const rawNodes = cycle.slice(0, -1)
            const minNode = [...rawNodes].sort()[0]
            const minIndex = rawNodes.indexOf(minNode)
            const normalized = [...rawNodes.slice(minIndex), ...rawNodes.slice(0, minIndex)]
            const key = normalized.join('->')

            if (!cycleKeys.has(key)) {
              cycleKeys.add(key)
              detectedCycles.push(cycle)
            }
          }
        }
      }
    }

    recursionStack.pop()
    onStack.delete(node)
  }

  for (const node of localAdjacency.keys()) {
    if (!visited.has(node)) {
      dfs(node)
    }
  }

  return detectedCycles
}

/**
 * Builds a comprehensive dependency inventory and import graph for the project.
 */
export async function buildDependencyInventory(
  rootPath: string,
  scannedFiles: string[]
): Promise<DependencyInventory> {
  // 1. Read package.json safely
  let packageJson: Record<string, unknown> | null = null
  const packageJsonPath = path.join(rootPath, 'package.json')

  try {
    const raw = await fs.promises.readFile(packageJsonPath, 'utf8')
    packageJson = JSON.parse(raw)
  } catch {
    packageJson = null
  }

  // 2. Extract declared dependencies
  const declaredDependencies: DeclaredDependency[] = []
  const declaredDepMap = new Map<
    string,
    'dependency' | 'devDependency' | 'peerDependency' | 'optionalDependency'
  >()

  const extractDeps = (
    field: string,
    category: 'dependency' | 'devDependency' | 'peerDependency' | 'optionalDependency'
  ): void => {
    if (packageJson && packageJson[field] && typeof packageJson[field] === 'object') {
      const obj = packageJson[field] as Record<string, unknown>
      for (const [name, version] of Object.entries(obj)) {
        if (typeof version === 'string') {
          declaredDependencies.push({ name, version, category })
          declaredDepMap.set(name, category)
        }
      }
    }
  }

  extractDeps('dependencies', 'dependency')
  extractDeps('devDependencies', 'devDependency')
  extractDeps('peerDependencies', 'peerDependency')
  extractDeps('optionalDependencies', 'optionalDependency')

  // 3. Extract engine declarations & module type
  const engines: Record<string, string> = {}
  if (packageJson && packageJson.engines && typeof packageJson.engines === 'object') {
    const engObj = packageJson.engines as Record<string, unknown>
    for (const [k, v] of Object.entries(engObj)) {
      if (typeof v === 'string') {
        engines[k] = v
      }
    }
  }

  let moduleType: 'module' | 'commonjs' | 'unspecified' = 'unspecified'
  if (packageJson && typeof packageJson.type === 'string') {
    if (packageJson.type === 'module') moduleType = 'module'
    else if (packageJson.type === 'commonjs') moduleType = 'commonjs'
  }

  // 4. Determine lockfile type
  let lockfileType: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'none' = 'none'
  const rootFiles = new Set(scannedFiles.filter((f) => !f.includes(path.sep) && !f.includes('/')))
  if (rootFiles.has('package-lock.json')) lockfileType = 'npm'
  else if (rootFiles.has('pnpm-lock.yaml') || rootFiles.has('pnpm-lock.yml')) lockfileType = 'pnpm'
  else if (rootFiles.has('yarn.lock')) lockfileType = 'yarn'
  else if (rootFiles.has('bun.lockb') || rootFiles.has('bun.lock')) lockfileType = 'bun'

  // 5. Inspect source files and construct import graph
  const allFilesSet = new Set(scannedFiles.map((f) => f.replace(/\\/g, '/')))
  const codeFiles = scannedFiles.filter((f) => {
    const ext = path.extname(f).toLowerCase()
    return CODE_EXTENSIONS.has(ext)
  })

  const localAdjacency = new Map<string, Set<string>>()
  const externalImportMap = new Map<
    string,
    {
      packageName: string
      importedBy: Array<{ file: string; line: number }>
      isDeclared: boolean
      declarationCategory?: 'dependency' | 'devDependency' | 'peerDependency' | 'optionalDependency'
    }
  >()
  const unresolvedImports: Array<{ file: string; line: number; specifier: string }> = []
  const builtinCounts = new Map<string, { count: number; files: Set<string> }>()

  let totalImportStatements = 0

  for (const relativeFile of codeFiles) {
    const normalizedFile = relativeFile.replace(/\\/g, '/')
    const fullPath = path.join(rootPath, relativeFile)

    let content: string
    try {
      content = await fs.promises.readFile(fullPath, 'utf8')
    } catch {
      continue
    }

    const imports = extractImportsFromSource(content)
    totalImportStatements += imports.length

    for (const imp of imports) {
      const specifier = imp.specifier.trim()
      if (!specifier) continue

      if (specifier.startsWith('.') || specifier.startsWith('/')) {
        // Local relative import
        const resolved = resolveRelativeImport(normalizedFile, specifier, allFilesSet)
        if (resolved) {
          if (!localAdjacency.has(normalizedFile)) {
            localAdjacency.set(normalizedFile, new Set())
          }
          localAdjacency.get(normalizedFile)!.add(resolved)
        } else {
          unresolvedImports.push({
            file: normalizedFile,
            line: imp.lineNumber,
            specifier
          })
        }
      } else if (isNodeBuiltin(specifier)) {
        // Node built-in module
        const cleanName = specifier.startsWith('node:') ? specifier.slice(5) : specifier
        const entry = builtinCounts.get(cleanName) || { count: 0, files: new Set<string>() }
        entry.count++
        entry.files.add(normalizedFile)
        builtinCounts.set(cleanName, entry)
      } else {
        // External package
        const pkgName = extractRootPackageName(specifier)
        const isDeclared = declaredDepMap.has(pkgName)
        const category = declaredDepMap.get(pkgName)

        if (!externalImportMap.has(pkgName)) {
          externalImportMap.set(pkgName, {
            packageName: pkgName,
            importedBy: [],
            isDeclared,
            ...(category ? { declarationCategory: category } : {})
          })
        }
        externalImportMap.get(pkgName)!.importedBy.push({
          file: normalizedFile,
          line: imp.lineNumber
        })
      }
    }
  }

  // 6. Detect circular dependencies
  const cyclicImports = detectCyclicImports(localAdjacency)

  const importedBuiltins = Array.from(builtinCounts.entries()).map(([name, data]) => ({
    name,
    count: data.count,
    files: Array.from(data.files)
  }))

  const localGraph: Record<string, string[]> = {}
  for (const [file, neighbors] of localAdjacency.entries()) {
    localGraph[file] = Array.from(neighbors)
  }

  return {
    declaredDependencies,
    engines,
    ...(packageJson && typeof packageJson.packageManager === 'string'
      ? { packageManager: packageJson.packageManager }
      : {}),
    lockfileType,
    moduleType,
    externalImports: Array.from(externalImportMap.values()),
    unresolvedImports,
    cyclicImports,
    importedBuiltins,
    localGraph,
    stats: {
      totalFilesParsed: codeFiles.length,
      totalImportStatements,
      totalExternalPackages: externalImportMap.size,
      totalDeclaredDeps: declaredDependencies.length
    }
  }
}
