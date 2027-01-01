# Modernization Engine

[![CI](https://github.com/simran611/modernization-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/simran611/modernization-engine/actions/workflows/ci.yml)

A **local-first desktop application** for analyzing, planning, executing, and verifying software modernization and dependency upgrades—without autonomous code rewrites or silent command execution.

Built with **Electron**, **React 19**, and **TypeScript**, the engine treats codebase modernization as a deterministic, auditable engineering workflow: **Inspect → Analyze → Plan → Approve → Apply → Verify → Rollback**.

---

## Why This Exists

Upgrading runtimes (e.g., Node.js LTS) or core dependencies often breaks transitive imports, peer constraints, or runtime behavior silently. Modernization Engine provides a safe, reviewable workspace that answers three questions before and after every change:

1. **What could break and why?** — evidence-backed compatibility and impact analysis.
2. **What exact edits are required?** — deterministic changeset proposals with unified diffs and SHA-256 guards.
3. **Did behavior hold up?** — immutable baseline snapshots compared against candidate runs with one-click rollback.

---

## Core Capabilities

- **Safe Project Inspection:** Read-only project detection (languages, frameworks, package managers, configs, test setup) via native OS folder dialogs with strict traversal limits.
- **Compatibility & Impact Analysis:** Static JS/TS import graph resolution, cycle detection, runtime compatibility checks (semver engine evaluation), and reverse-dependency BFS impact mapping.
- **Controlled Change Execution:** Human-approved `ChangeSet` proposals with unified diffs, pre-execution SHA-256 stale-file verification, atomic writes, and isolated recovery records for safe rollback.
- **Baseline & Behavioral Verification:** Captures immutable baseline outputs and compares candidate runs (`PASS`/`FAIL` regressions and normalized output diffs) with an explicit audit trail.
- **Evidence & Audit Trail:** Links modernization targets, risks, applied diffs, and verification outcomes into a reproducible record stored outside the target repository.
- **Evidence-Grounded Advisory Assistant:** Explains impact, findings, prioritization, and verification outcomes using only deterministic engine evidence—with secret redaction, prompt-injection delimiter neutralization, citation grounding checks, prohibited safety-claim detection, and timeout fallback. Defaults to a local deterministic provider (no external API keys required; never mutates files or approves changes).

---

## Architecture

```mermaid
flowchart LR
  UI["Renderer (React 19 + TS / Strict CSP)"] <-->|"Typed contextBridge (window.api)"| Preload["Preload Bridge"]
  Preload <-->|"Validated IPC"| Main["Main Process (Node.js)"]
  Main --> Analysis["Static Analysis & Impact Planner"]
  Main --> Changes["Change Executor & SHA-256 Guard"]
  Main --> Verify["Verification Runner (shell: false)"]
  Main --> Store["Isolated Local Storage (History & Recovery)"]
```

- **Strict Process Isolation:** Node integration is disabled in the renderer; communication flows solely through a frozen, strongly typed `contextBridge` contract.
- **Defensive Execution Model:** Verification checks require explicit user approval, spawn with `shell: false`, enforce an executable allowlist, sanitize environment variables, and cap output buffers and timeouts.
- **Zero Repository Pollution:** Verification history and rollback snapshots live in application `userData`, never inside the analyzed project.

---

## Tech Stack

- **Desktop:** Electron, electron-vite, electron-builder
- **Frontend:** React 19, TypeScript, Vite 8
- **Testing & Quality:** Node.js native test runner (`node --test`, **121** tests across 29 suites), ESLint, Prettier, GitHub Actions CI
- **Target Platforms:** Windows, macOS, Linux

---

## Getting Started

```bash
# Install dependencies
npm install

# Run in development mode
npm run dev

# Run unit tests
npm test

# Typecheck and build production bundles
npm run build
```

---

## Project Structure

```text
src/
├── main/       # Electron lifecycle, IPC handlers, scanners, planners, executors, verification
├── preload/    # Restricted, typed contextBridge contract
└── renderer/   # React 19 workspace UI (findings, diffs, verification, audit trail)
test/           # Automated unit & integration tests across core services
```

---

## Known Limitations

- Empirical checks (`typecheck`, `test`, `build`) confirm observed behavior on tested paths and do **not** guarantee mathematical equivalence across untested runtime branches.
- Complex multi-file AST refactors are intentionally out of scope for automatic writes and flagged for manual review.
- The built-in advisory assistant ships with a local deterministic rules provider by default; no external LLM is bundled or required.
