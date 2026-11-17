import { spawn, type ChildProcess } from 'child_process'
import * as crypto from 'crypto'
import type {
  VerificationCheck,
  VerificationStatus,
  VerificationEnvironment
} from '../../preload/index.d'

const ALLOWED_EXECUTABLES = new Set(['npx', 'npm', 'node', 'tsc', 'pnpm', 'yarn', 'bun'])
const MAX_OUTPUT_BYTES = 512 * 1024 // 512 KB

export interface ExecutionResult {
  exitCode: number | null
  stdout: string
  stderr: string
  durationMs: number
  outputHash: string
  status: VerificationStatus
  environment: VerificationEnvironment
  errorMessage?: string
}

/**
 * Resolves the platform-specific executable name safely without shell invocation.
 */
export function resolveSafeExecutable(executable: string): string {
  const baseName = executable.toLowerCase().trim()
  if (!ALLOWED_EXECUTABLES.has(baseName)) {
    throw new Error(
      `Unauthorized executable: "${executable}". Allowed: ${Array.from(ALLOWED_EXECUTABLES).join(', ')}`
    )
  }

  if (process.platform === 'win32') {
    if (baseName === 'npx' || baseName === 'npm' || baseName === 'pnpm' || baseName === 'yarn') {
      return `${baseName}.cmd`
    }
  }

  return baseName
}

/**
 * Builds a sanitized, minimal environment for child process execution.
 * Avoids leaking confidential tokens or arbitrary environment variables.
 */
export function buildSanitizedEnvironment(): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'] || '',
    PATHEXT: process.env['PATHEXT'] || '',
    SYSTEMROOT: process.env['SYSTEMROOT'] || '',
    WINDIR: process.env['WINDIR'] || '',
    TEMP: process.env['TEMP'] || '',
    TMP: process.env['TMP'] || '',
    USERPROFILE: process.env['USERPROFILE'] || '',
    HOME: process.env['HOME'] || '',
    HOMEPATH: process.env['HOMEPATH'] || '',
    HOMEDRIVE: process.env['HOMEDRIVE'] || '',
    NODE_ENV: 'test',
    CI: 'true',
    FORCE_COLOR: '0',
    NO_COLOR: '1'
  }
}

/**
 * Safely executes an approved verification check inside a child process.
 *
 * Security guarantees:
 * - `shell: false` is strictly enforced.
 * - Executables are validated against a strict allowlist.
 * - Arguments are strictly typed arrays passed directly from the check definition.
 * - Output buffers are strictly bounded to prevent memory exhaustion.
 * - Strict execution timeouts are enforced.
 */
export async function executeVerificationCheck(
  projectRoot: string,
  check: VerificationCheck
): Promise<ExecutionResult> {
  const resolvedBin = resolveSafeExecutable(check.executable)
  const args = [...check.args]
  const timeoutMs = check.timeoutMs > 0 ? check.timeoutMs : 30000

  const environment: VerificationEnvironment = {
    nodeVersion: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    osRelease: process.version
  }

  return new Promise<ExecutionResult>((resolve) => {
    const startTime = Date.now()
    let stdoutBuffer = ''
    let stderrBuffer = ''
    let stdoutTruncated = false
    let stderrTruncated = false
    let isTimedOut = false
    let isSettled = false

    let child: ChildProcess | null = null

    const finish = (
      exitCode: number | null,
      status: VerificationStatus,
      errorMessage?: string
    ): void => {
      if (isSettled) return
      isSettled = true

      if (timeoutTimer) {
        clearTimeout(timeoutTimer)
      }

      const durationMs = Date.now() - startTime

      let finalStdout = stdoutBuffer
      if (stdoutTruncated) {
        finalStdout += '\n[Output truncated: exceeded 512KB buffer limit]'
      }

      let finalStderr = stderrBuffer
      if (stderrTruncated) {
        finalStderr += '\n[Output truncated: exceeded 512KB buffer limit]'
      }

      // Compute SHA-256 hash of normalized output
      const hashContent = `${finalStdout}\n---STDERR---\n${finalStderr}`
      const outputHash = crypto.createHash('sha256').update(hashContent, 'utf8').digest('hex')

      resolve({
        exitCode,
        stdout: finalStdout,
        stderr: finalStderr,
        durationMs,
        outputHash,
        status,
        environment,
        errorMessage
      })
    }

    const timeoutTimer = setTimeout(() => {
      isTimedOut = true
      if (child && !child.killed) {
        try {
          if (process.platform === 'win32' && child.pid) {
            // Spawn taskkill to kill child process tree on Windows
            spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], {
              windowsHide: true,
              shell: false
            })
          } else {
            child.kill('SIGKILL')
          }
        } catch {
          // Process may have already exited
        }
      }
      finish(null, 'timeout', `Execution timed out after ${timeoutMs}ms`)
    }, timeoutMs)

    try {
      if (process.platform === 'win32' && resolvedBin.toLowerCase().endsWith('.cmd')) {
        const comSpec = process.env['ComSpec'] || 'cmd.exe'
        child = spawn(comSpec, ['/d', '/s', '/c', resolvedBin, ...args], {
          cwd: projectRoot,
          shell: false,
          windowsHide: true,
          env: buildSanitizedEnvironment()
        })
      } else {
        child = spawn(resolvedBin, args, {
          cwd: projectRoot,
          shell: false,
          windowsHide: true,
          env: buildSanitizedEnvironment()
        })
      }
    } catch (err) {
      clearTimeout(timeoutTimer)
      const msg = err instanceof Error ? err.message : String(err)
      finish(null, 'error', `Failed to spawn process: ${msg}`)
      return
    }

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const text = chunk.toString()
      if (Buffer.byteLength(stdoutBuffer + text, 'utf8') > MAX_OUTPUT_BYTES) {
        stdoutTruncated = true
        if (Buffer.byteLength(stdoutBuffer, 'utf8') < MAX_OUTPUT_BYTES) {
          stdoutBuffer += text.slice(0, 1024)
        }
      } else {
        stdoutBuffer += text
      }
    })

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const text = chunk.toString()
      if (Buffer.byteLength(stderrBuffer + text, 'utf8') > MAX_OUTPUT_BYTES) {
        stderrTruncated = true
        if (Buffer.byteLength(stderrBuffer, 'utf8') < MAX_OUTPUT_BYTES) {
          stderrBuffer += text.slice(0, 1024)
        }
      } else {
        stderrBuffer += text
      }
    })

    child.on('error', (err: Error) => {
      clearTimeout(timeoutTimer)
      finish(null, 'error', `Process execution error: ${err.message}`)
    })

    child.on('close', (code: number | null) => {
      if (isTimedOut) return

      let status: VerificationStatus
      if (code === 0) {
        status = 'pass'
      } else if (code !== null) {
        status = 'fail'
      } else {
        status = 'error'
      }

      finish(code, status)
    })
  })
}
