import * as fs from 'fs'
import * as path from 'path'
import type {
  ProjectSummary,
  LanguageStat,
  TestDetails,
  ScanStats,
  CompatibilityReport
} from '../../preload/index.d'
import { buildDependencyInventory } from './dependencyScanner.ts'
import { evaluateCompatibilityRules } from './compatibilityRules.ts'

const MAX_FILES = 5000
const MAX_DEPTH = 6

const IGNORED_DIRECTORY_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  '.idea',
  '.vscode',
  'target',
  'bin',
  'obj',
  '.svn',
  '.hg'
])

// Recognized extensions and corresponding language labels
const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.json': 'JSON',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.sass': 'Sass',
  '.less': 'Less',
  '.py': 'Python',
  '.java': 'Java',
  '.go': 'Go',
  '.rs': 'Rust',
  '.cs': 'C#',
  '.cpp': 'C++',
  '.c': 'C',
  '.cc': 'C++',
  '.cxx': 'C++',
  '.h': 'C/C++ Header',
  '.hpp': 'C++ Header',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.sql': 'SQL',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.zsh': 'Shell',
  '.ps1': 'PowerShell',
  '.md': 'Markdown',
  '.markdown': 'Markdown',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.xml': 'XML',
  '.svg': 'SVG'
}

// Config file patterns to check
const KNOWN_CONFIG_NAMES = new Set([
  'package.json',
  'tsconfig.json',
  'tsconfig.node.json',
  'tsconfig.web.json',
  'tsconfig.base.json',
  'jsconfig.json',
  'electron-builder.yml',
  'electron-builder.yaml',
  'electron-builder.json',
  'electron.vite.config.ts',
  'electron.vite.config.js',
  'electron.vite.config.mjs',
  'vite.config.ts',
  'vite.config.js',
  'vite.config.mjs',
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'webpack.config.js',
  'webpack.config.ts',
  'rollup.config.js',
  'rollup.config.ts',
  'rollup.config.mjs',
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.ts',
  '.eslintrc.js',
  '.eslintrc.json',
  '.eslintrc.yml',
  '.eslintrc.yaml',
  '.eslintrc',
  'prettier.config.js',
  'prettier.config.mjs',
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.yml',
  '.prettierrc.yaml',
  '.prettierrc.js',
  'babel.config.js',
  'babel.config.json',
  '.babelrc',
  'jest.config.js',
  'jest.config.ts',
  'vitest.config.ts',
  'vitest.config.js',
  'tailwind.config.js',
  'tailwind.config.ts',
  'postcss.config.js',
  'postcss.config.mjs',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'pom.xml',
  'build.gradle',
  'Cargo.toml',
  'pyproject.toml',
  'requirements.txt',
  'go.mod'
])

interface RawScanResults {
  fileCount: number
  dirCount: number
  isTruncated: boolean
  truncationReason?: string
  files: string[]
  languageCounts: Map<string, { language: string; extension: string; count: number }>
  testFilesCount: number
  configFiles: string[]
}

/**
 * Safely traverses the target project directory with limits on depth and file count.
 */
export async function traverseDirectory(rootPath: string): Promise<RawScanResults> {
  const languageCounts = new Map<string, { language: string; extension: string; count: number }>()
  const files: string[] = []
  const configFiles: string[] = []
  let testFilesCount = 0
  let totalFiles = 0
  let totalDirs = 0
  let isTruncated = false
  let truncationReason: string | undefined

  interface QueueItem {
    dirPath: string
    depth: number
  }

  const queue: QueueItem[] = [{ dirPath: rootPath, depth: 0 }]

  while (queue.length > 0) {
    const current = queue.shift()!
    totalDirs++

    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(current.dirPath, { withFileTypes: true })
    } catch {
      // Unreadable directory (e.g. permissions error) - skip gracefully
      continue
    }

    for (const entry of entries) {
      if (totalFiles >= MAX_FILES) {
        isTruncated = true
        truncationReason = `Scan reached the limit of ${MAX_FILES} files. Results may be partial.`
        break
      }

      const fullPath = path.join(current.dirPath, entry.name)
      const relativePath = path.relative(rootPath, fullPath)

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORY_NAMES.has(entry.name)) {
          continue
        }
        if (current.depth + 1 > MAX_DEPTH) {
          isTruncated = true
          truncationReason = `Scan reached the traversal depth limit of ${MAX_DEPTH}. Deep subdirectories skipped.`
          continue
        }
        queue.push({ dirPath: fullPath, depth: current.depth + 1 })
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        totalFiles++
        files.push(relativePath)

        const ext = path.extname(entry.name).toLowerCase()
        if (ext && EXTENSION_LANGUAGE_MAP[ext]) {
          const lang = EXTENSION_LANGUAGE_MAP[ext]
          const existing = languageCounts.get(lang)
          if (existing) {
            existing.count++
          } else {
            languageCounts.set(lang, { language: lang, extension: ext, count: 1 })
          }
        }

        // Check for test file patterns
        const lowerName = entry.name.toLowerCase()
        const lowerRel = relativePath.replace(/\\/g, '/').toLowerCase()
        if (
          lowerName.includes('.test.') ||
          lowerName.includes('.spec.') ||
          lowerName.endsWith('test.ts') ||
          lowerName.endsWith('test.js') ||
          lowerRel.includes('/__tests__/') ||
          lowerRel.startsWith('__tests__/') ||
          lowerRel.includes('/tests/') ||
          lowerRel.startsWith('tests/') ||
          lowerRel.includes('/test/') ||
          lowerRel.startsWith('test/')
        ) {
          testFilesCount++
        }

        // Check for configuration file presence
        if (KNOWN_CONFIG_NAMES.has(entry.name)) {
          configFiles.push(relativePath)
        }
      }
    }

    if (isTruncated && totalFiles >= MAX_FILES) {
      break
    }
  }

  return {
    fileCount: totalFiles,
    dirCount: totalDirs,
    isTruncated,
    truncationReason,
    files,
    languageCounts,
    testFilesCount,
    configFiles
  }
}

/**
 * Inspects a project directory and produces a structured, safe ProjectSummary.
 */
export async function inspectProject(
  rootPath: string,
  options?: { targetNodeVersion?: string }
): Promise<ProjectSummary> {
  const stat = await fs.promises.stat(rootPath)
  if (!stat.isDirectory()) {
    throw new Error(`The selected path is not a directory: ${rootPath}`)
  }

  const scan = await traverseDirectory(rootPath)

  // Parse package.json if present
  let packageJson: Record<string, unknown> | null = null
  const packageJsonPath = path.join(rootPath, 'package.json')
  try {
    const rawPkg = await fs.promises.readFile(packageJsonPath, 'utf8')
    packageJson = JSON.parse(rawPkg)
  } catch {
    // package.json missing or invalid JSON - proceed without it
  }

  // Determine Project Name
  let projectName = path.basename(rootPath)
  if (packageJson && typeof packageJson.name === 'string' && packageJson.name.trim().length > 0) {
    projectName = packageJson.name.trim()
  }

  // Package Manager Detection
  let packageManager: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'Unknown' = 'Unknown'
  const rootFiles = new Set(
    scan.files.filter((f) => !f.includes(path.sep) && !f.includes('/')).map((f) => f.toLowerCase())
  )

  if (rootFiles.has('package-lock.json')) {
    packageManager = 'npm'
  } else if (rootFiles.has('pnpm-lock.yaml') || rootFiles.has('pnpm-lock.yml')) {
    packageManager = 'pnpm'
  } else if (rootFiles.has('yarn.lock')) {
    packageManager = 'yarn'
  } else if (rootFiles.has('bun.lockb') || rootFiles.has('bun.lock')) {
    packageManager = 'bun'
  } else if (packageJson && typeof packageJson.packageManager === 'string') {
    const pmField = packageJson.packageManager.toLowerCase()
    if (pmField.startsWith('pnpm')) packageManager = 'pnpm'
    else if (pmField.startsWith('yarn')) packageManager = 'yarn'
    else if (pmField.startsWith('npm')) packageManager = 'npm'
    else if (pmField.startsWith('bun')) packageManager = 'bun'
  }

  // Collect dependencies for framework and test detection
  const allDeps = new Set<string>()
  if (packageJson) {
    if (packageJson.dependencies && typeof packageJson.dependencies === 'object') {
      Object.keys(packageJson.dependencies).forEach((d) => allDeps.add(d))
    }
    if (packageJson.devDependencies && typeof packageJson.devDependencies === 'object') {
      Object.keys(packageJson.devDependencies).forEach((d) => allDeps.add(d))
    }
  }

  // Framework Detection
  let framework = 'Unknown'
  if (allDeps.has('next')) {
    framework = 'Next.js'
  } else if (allDeps.has('@remix-run/react')) {
    framework = 'Remix'
  } else if (allDeps.has('@angular/core')) {
    framework = 'Angular'
  } else if (allDeps.has('vue') || allDeps.has('nuxt')) {
    framework = allDeps.has('nuxt') ? 'Nuxt' : 'Vue'
  } else if (allDeps.has('svelte') || allDeps.has('@sveltejs/kit')) {
    framework = allDeps.has('@sveltejs/kit') ? 'SvelteKit' : 'Svelte'
  } else if (allDeps.has('react') || allDeps.has('react-dom')) {
    if (allDeps.has('electron')) {
      framework = 'Electron + React'
    } else {
      framework = 'React'
    }
  } else if (allDeps.has('electron')) {
    framework = 'Electron'
  } else if (allDeps.has('@nestjs/core')) {
    framework = 'NestJS'
  } else if (allDeps.has('express')) {
    framework = 'Express'
  } else if (allDeps.has('fastify')) {
    framework = 'Fastify'
  } else if (allDeps.has('koa')) {
    framework = 'Koa'
  } else if (allDeps.has('vite')) {
    framework = 'Vite'
  }

  // Project Type Detection
  let projectType = 'Unknown'
  const hasTsConfig = scan.configFiles.some((f) => f.startsWith('tsconfig'))
  const tsCount = scan.languageCounts.get('TypeScript')?.count || 0
  const jsCount = scan.languageCounts.get('JavaScript')?.count || 0

  if (packageJson) {
    if (hasTsConfig || tsCount > 0) {
      projectType = 'Node.js (TypeScript)'
    } else {
      projectType = 'Node.js (JavaScript)'
    }
  } else if (scan.configFiles.includes('pom.xml') || scan.configFiles.includes('build.gradle')) {
    projectType = 'Java'
  } else if (
    scan.configFiles.includes('pyproject.toml') ||
    scan.configFiles.includes('requirements.txt')
  ) {
    projectType = 'Python'
  } else if (scan.configFiles.includes('Cargo.toml')) {
    projectType = 'Rust'
  } else if (scan.configFiles.includes('go.mod')) {
    projectType = 'Go'
  } else if (tsCount > 0) {
    projectType = 'TypeScript'
  } else if (jsCount > 0) {
    projectType = 'JavaScript'
  }

  // Test Detection
  let hasTestScript = false
  if (packageJson && packageJson.scripts && typeof packageJson.scripts === 'object') {
    const scripts = packageJson.scripts as Record<string, unknown>
    for (const [key, val] of Object.entries(scripts)) {
      if (key === 'test' || key.startsWith('test:') || key.startsWith('test-')) {
        if (typeof val === 'string') {
          const lowerVal = val.toLowerCase().trim()
          // Ignore npm's default placeholder "echo \"Error: no test specified\" && exit 1"
          if (!lowerVal.includes('no test specified') && !lowerVal.includes('exit 1')) {
            hasTestScript = true
            break
          }
        }
      }
    }
  }

  let testFramework: string | undefined
  if (allDeps.has('vitest')) testFramework = 'Vitest'
  else if (allDeps.has('jest')) testFramework = 'Jest'
  else if (allDeps.has('mocha')) testFramework = 'Mocha'
  else if (allDeps.has('ava')) testFramework = 'AVA'
  else if (allDeps.has('@playwright/test') || allDeps.has('playwright'))
    testFramework = 'Playwright'
  else if (allDeps.has('cypress')) testFramework = 'Cypress'

  const hasTests = scan.testFilesCount > 0 || hasTestScript

  const testDetails: TestDetails = {
    hasTestScript,
    testFilesCount: scan.testFilesCount,
    ...(testFramework ? { framework: testFramework } : {})
  }

  // Language Breakdown Calculation
  const totalCategorizedFiles = Array.from(scan.languageCounts.values()).reduce(
    (sum, l) => sum + l.count,
    0
  )

  const languages: LanguageStat[] = Array.from(scan.languageCounts.values())
    .map((item) => ({
      language: item.language,
      extension: item.extension,
      fileCount: item.count,
      percentage:
        totalCategorizedFiles > 0 ? Math.round((item.count / totalCategorizedFiles) * 1000) / 10 : 0
    }))
    .sort((a, b) => b.fileCount - a.fileCount)

  const scanStats: ScanStats = {
    totalFilesScanned: scan.fileCount,
    totalDirectoriesScanned: scan.dirCount,
    scanTruncated: scan.isTruncated,
    ...(scan.truncationReason ? { truncationReason: scan.truncationReason } : {})
  }

  // Build dependency inventory & evaluate deterministic compatibility rules
  const inventory = await buildDependencyInventory(rootPath, scan.files)
  const compatibilityReport = evaluateCompatibilityRules(inventory, {
    targetNodeVersion: options?.targetNodeVersion
  })

  return {
    name: projectName,
    path: rootPath,
    projectType,
    framework,
    packageManager,
    languages,
    configFiles: scan.configFiles.sort(),
    hasTests,
    testDetails,
    scanStats,
    compatibilityReport
  }
}

/**
 * Re-runs compatibility rules for the selected project with a specified target Node version.
 */
export async function runCompatibilityAnalysis(
  rootPath: string,
  targetNodeVersion?: string
): Promise<CompatibilityReport> {
  const scan = await traverseDirectory(rootPath)
  const inventory = await buildDependencyInventory(rootPath, scan.files)
  return evaluateCompatibilityRules(inventory, { targetNodeVersion })
}
