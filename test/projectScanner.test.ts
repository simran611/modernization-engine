import test from 'node:test'
import assert from 'node:assert'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { inspectProject, traverseDirectory } from '../src/main/services/projectScanner.ts'

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mod-engine-test-'))
}

function cleanupTempDir(dirPath: string): void {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true })
  } catch {
    // Ignore cleanup errors
  }
}

test('detects Node.js (TypeScript) project with React, npm, and Vitest', async () => {
  const dir = createTempDir()
  try {
    // Create package.json
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'sample-react-app',
        dependencies: {
          react: '^19.0.0',
          'react-dom': '^19.0.0'
        },
        devDependencies: {
          typescript: '^5.0.0',
          vitest: '^1.0.0'
        },
        scripts: {
          test: 'vitest run'
        }
      })
    )

    // Create lockfile
    fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}')

    // Create tsconfig
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{}')

    // Create source files
    const srcDir = path.join(dir, 'src')
    fs.mkdirSync(srcDir)
    fs.writeFileSync(path.join(srcDir, 'App.tsx'), 'export const App = () => <div>Hello</div>')
    fs.writeFileSync(path.join(srcDir, 'index.ts'), "console.log('init')")
    fs.writeFileSync(path.join(srcDir, 'App.test.tsx'), "test('renders', () => {})")

    const summary = await inspectProject(dir)

    assert.strictEqual(summary.name, 'sample-react-app')
    assert.strictEqual(summary.projectType, 'Node.js (TypeScript)')
    assert.strictEqual(summary.framework, 'React')
    assert.strictEqual(summary.packageManager, 'npm')
    assert.strictEqual(summary.hasTests, true)
    assert.strictEqual(summary.testDetails.hasTestScript, true)
    assert.strictEqual(summary.testDetails.testFilesCount, 1)
    assert.strictEqual(summary.testDetails.framework, 'Vitest')
    assert.ok(summary.configFiles.includes('package.json'))
    assert.ok(summary.configFiles.includes('tsconfig.json'))

    const tsLang = summary.languages.find((l) => l.language === 'TypeScript')
    assert.ok(tsLang)
    assert.strictEqual(tsLang.fileCount, 3)
  } finally {
    cleanupTempDir(dir)
  }
})

test('detects pnpm and Express in a JavaScript project', async () => {
  const dir = createTempDir()
  try {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: 'sample-api',
        dependencies: {
          express: '^4.19.0'
        }
      })
    )

    fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 5.4')

    fs.writeFileSync(path.join(dir, 'index.js'), 'const express = require("express");')
    fs.writeFileSync(path.join(dir, 'routes.js'), 'module.exports = {};')

    const summary = await inspectProject(dir)

    assert.strictEqual(summary.name, 'sample-api')
    assert.strictEqual(summary.projectType, 'Node.js (JavaScript)')
    assert.strictEqual(summary.framework, 'Express')
    assert.strictEqual(summary.packageManager, 'pnpm')
    assert.strictEqual(summary.hasTests, false)

    const jsLang = summary.languages.find((l) => l.language === 'JavaScript')
    assert.ok(jsLang)
    assert.strictEqual(jsLang.fileCount, 2)
  } finally {
    cleanupTempDir(dir)
  }
})

test('skips ignored directories like node_modules, .git, and dist', async () => {
  const dir = createTempDir()
  try {
    fs.writeFileSync(path.join(dir, 'index.ts'), "console.log('root')")

    // Create node_modules and .git
    const nmDir = path.join(dir, 'node_modules', 'dep')
    fs.mkdirSync(nmDir, { recursive: true })
    fs.writeFileSync(path.join(nmDir, 'index.js'), 'module.exports = 1')

    const gitDir = path.join(dir, '.git', 'objects')
    fs.mkdirSync(gitDir, { recursive: true })
    fs.writeFileSync(path.join(gitDir, 'commit.ts'), 'ignored')

    const distDir = path.join(dir, 'dist')
    fs.mkdirSync(distDir)
    fs.writeFileSync(path.join(distDir, 'bundle.js'), 'ignored')

    const scan = await traverseDirectory(dir)

    // Only index.ts in root should be detected
    assert.strictEqual(scan.fileCount, 1)
    assert.strictEqual(scan.files[0], 'index.ts')
  } finally {
    cleanupTempDir(dir)
  }
})

test('handles projects without package.json or identifiable types gracefully', async () => {
  const dir = createTempDir()
  try {
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'plain text')

    const summary = await inspectProject(dir)

    assert.strictEqual(summary.name, path.basename(dir))
    assert.strictEqual(summary.projectType, 'Unknown')
    assert.strictEqual(summary.framework, 'Unknown')
    assert.strictEqual(summary.packageManager, 'Unknown')
    assert.strictEqual(summary.hasTests, false)
    assert.strictEqual(summary.languages.length, 0)
    assert.strictEqual(summary.scanStats.totalFilesScanned, 1)
  } finally {
    cleanupTempDir(dir)
  }
})

test('rejects non-directory paths with descriptive error', async () => {
  const dir = createTempDir()
  const filePath = path.join(dir, 'file.txt')
  try {
    fs.writeFileSync(filePath, 'hello')
    await assert.rejects(async () => {
      await inspectProject(filePath)
    }, /not a directory/)
  } finally {
    cleanupTempDir(dir)
  }
})
