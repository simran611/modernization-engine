# Modernization Engine

A local-first desktop application for software modernization and migration verification.

## Technology Stack

- **Desktop Framework:** Electron
- **UI Layer:** React 19 + TypeScript
- **Build & Dev Tooling:** electron-vite + Vite 8
- **Platform:** Windows, macOS, Linux
- **Local Persistence:** SQLite (planned for local migration history)

## Architecture & Security Model

- **Main Process (`src/main`):** Coordinates Electron lifecycle, native window management, external URL routing, native directory selection dialogs, and read-only project inspection. Node integration is completely disabled in the UI window and strict sandboxing is enforced.
- **Preload Bridge (`src/preload`):** Implements an isolated, restricted API bridge (`window.api`) using Electron's `contextBridge`. Arbitrary IPC listeners/emitters are withheld to protect against unauthorized renderer access.
- **Renderer (`src/renderer`):** A React 19 + TypeScript frontend with a strict Content Security Policy (`CSP`), communicating with the main process solely through the strongly-typed `window.api` contract.

## Features & Milestones

### Milestone 1: Safe Local Project Selection & Detection

- **Native OS Folder Selection:** Renderer initiates selection via the main process's native directory dialog. Paths are never accepted directly from renderer inputs, preventing path injection or arbitrary filesystem traversal.
- **Safe Read-Only Project Inspection:**
  - Identifies project type (`Node.js (TypeScript)`, `Node.js (JavaScript)`, or language-specific types).
  - Identifies frameworks (`Next.js`, `React`, `Vue`, `Angular`, `Electron`, `Express`, `NestJS`, `Vite`, etc.).
  - Detects package managers (`npm`, `pnpm`, `yarn`, `bun`).
  - Catalogs recognized configuration files (`package.json`, `tsconfig.json`, `vite.config.*`, etc.).
  - Evaluates test suite presence (test script detection and test file recognition).
  - Calculates language composition and percentage breakdown across recognized source extensions.
- **Defensive Traversal Controls:**
  - Enforces a maximum scan limit of 5,000 files and maximum traversal depth of 6 directories.
  - Automatically skips large/noisy directories (`node_modules`, `.git`, `dist`, `build`, `out`, `coverage`, `.next`, etc.).
  - Gracefully reports truncated scans without crashing.
  - Zero destructive operations: never installs packages, executes scripts, or alters scanned files.

### Milestone 2: Dependency Inventory & Evidence-Based Compatibility Risk Analysis

- **Dependency Inventory:**
  - Parses `package.json` to extract `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`, and declared `engines`.
  - Statically analyzes JavaScript and TypeScript source files to extract import/require statements with exact line numbers.
  - Resolves relative imports conservatively across extensions (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.json`) and directory index files.
  - Flags unresolved relative imports and local circular dependency cycles.
  - Identifies imported Node.js built-ins (`fs`, `path`, `crypto`, `punycode`, etc.) and external packages.
- **Deterministic Compatibility Rule Engine:**
  - **`NODE_ENGINE_CONFLICT`:** Compares declared `engines.node` with user-selected target Node.js version using a self-contained semver range evaluator.
  - **`UNDECLARED_DEPENDENCY`:** Flags external packages imported in source code that are missing from `package.json`.
  - **`DEV_DEPENDENCY_IN_PRODUCTION`:** Flags packages declared in `devDependencies` that are imported in production application files.
  - **`UNRESOLVED_LOCAL_IMPORT`:** Flags relative imports that cannot be resolved to any candidate file.
  - **`CYCLIC_DEPENDENCY`:** Identifies circular import loops between local modules.
  - **`DEPRECATED_BUILTIN_MODULE`:** Flags deprecated built-in modules (e.g. `punycode` in Node 21+, `domain`).
  - **`MODULE_FORMAT_MISMATCH`:** Flags configuration contradictions (e.g. `type: "module"` with CommonJS `ts-node`).
  - **`UNVERIFIED_PEER_DEPENDENCY`:** Distinguishes unverified peer dependencies from confirmed errors, providing verification steps.
- **Interactive Target Runtime Selector:**
  - Users can select a target Node.js runtime (`Node 18`, `Node 20`, `Node 22`, `Node 24`), instantly re-evaluating compatibility rules.
- **Evidence-Backed Findings:**
  - Every finding includes rule ID, title, severity (`error`, `warning`, `info`), confidence (`confirmed`, `potential`, `unverified`), affected file & line, observed evidence, suggested verification steps, and explicit limitations.

### Milestone 3: Baseline Capture & Behavioral Verification

- **Empirical Behavioral Verification Layer:**
  - Establishes a verification safety layer to verify whether modernized applications preserve observed behavioral correctness.
  - Captures immutable **Baseline** snapshots of observable results (exit codes, execution duration, normalized output hashes, stdout, stderr, and host environment).
  - Supports **Candidate Runs** and computes deterministic comparisons:
    - `PASS → PASS`: Behavior verified consistent / preserved.
    - `PASS → FAIL`: Verification regression detected.
    - `FAIL → PASS`: Previously failing check now passes (improvement).
    - `FAIL → FAIL`: Both runs failed (either changed exit codes or persistent failure).
- **Strictly Controlled, Safe Execution Model:**
  - **Zero Silent Execution:** Repository code is never executed silently or automatically.
  - **Explicit Approval Workflow:** Every execution requires explicit user consent, displaying target check, executable, argument arrays, working directory, timeout, and safety notes.
  - **Forbidden Shell Chaining:** Spawns child processes strictly with `shell: false`. Shell concatenation, redirection operators, and arbitrary renderer command strings are prohibited.
  - **Executable Allowlist:** Only verified executables (`npx`, `npm`, `node`, `tsc`, `pnpm`, `yarn`, `bun`) from predefined check models are allowed.
  - **Bounded Buffers & Timeouts:** Enforces a 512KB maximum output capacity and configurable timeouts to prevent memory flooding or runaway processes.
  - **Environment Sanitization:** Child processes receive a stripped environment containing only essential system variables (`PATH`, `TEMP`, `NODE_ENV: 'test'`, etc.), preventing confidential token leakage.
- **Output Normalization Engine:**
  - Normalizes ANSI escape sequences, line endings (`\r\n` vs `\n`), execution durations (`1.42s` -> `<DURATION>`), timestamps, and absolute filepaths before evaluating output equality.
  - Accurately classifies output comparison into `exact_match`, `normalized_match`, or `output_changed`.
- **Project-Isolated Local Storage:**
  - Stores verification history in local application user storage (`userData/verification-history/<hash>.json`).
  - Never pollutes or modifies the user's project repository.
  - Enforces immutability: once recorded, a baseline cannot be modified or overwritten.
  - Automatically recovers from missing or corrupted history files without crashing.
- **Important Behavioral Limitations:**
  - Passing a static typecheck or test suite is strong empirical evidence, but does **not** mathematically prove universal behavioral equivalence across untested code paths. This limitation is explicitly stated in both the UI and documentation.

### Milestone 4: Modernization Impact Analysis & Migration Planning

- **Answers the Core Question:**
  - _"If I modernize this project, what parts of the codebase may be affected, why are they affected, and what should I verify?"_
- **Explicit Modernization Targets:**
  - **Dependency Upgrades:** Target specific package versions (e.g., `react` `18.x` → `19.x`, `typescript` `4.x` → `5.x`).
  - **Runtime Upgrades:** Target major Node.js LTS versions (e.g., `Node 18` → `Node 22`, evaluating `package.json` `engines.node` constraints).
  - **Package Replacements:** Target migration from legacy libraries to modern alternatives (e.g., `moment` → `date-fns`).
  - **Preset Suggestions & Custom Targets:** Inspects declared dependencies to suggest context-aware presets while enabling users to specify custom targets without guessing.
- **Local Evidence-Based Impact Analysis:**
  - **Declaration Impact:** Flags manifest definitions in `dependencies`, `devDependencies`, or `engines.node`.
  - **Direct Import Impact:** Identifies every local source file that directly imports the target package, with exact line numbers and code snippets.
  - **Transitive Local Dependency Graph:** Computes the reverse dependency graph and performs BFS traversal (up to depth 3) to trace downstream local files affected indirectly (e.g., `react ➔ Button.tsx ➔ Header.tsx ➔ App.tsx`).
  - **Peer Dependency & Ecosystem Risks:** Detects unverified or conflicting peer relationships in the project ecosystem.
  - **Configuration Impact:** Identifies configuration files (`tsconfig.json`, `vite.config.*`, etc.) that may require updates.
- **Deterministic 7-Step Migration Roadmap:**
  - Ordered, reproducible migration plan explaining _why_ each step exists:
    1. Compatibility findings review.
    2. Configuration & runtime adjustments.
    3. Direct source import reviews.
    4. Transitive / downstream dependent verification.
    5. Peer dependency alignment.
    6. Baseline capture confirmation.
    7. Candidate verification & behavioral comparison.
- **Verification Linkage (`Change ➔ Impact ➔ Risk ➔ Verification`):**
  - Associates every impact item and migration step directly with applicable verification checks (`typecheck`, `test`, `build`).
  - Connects planning findings directly into the Milestone 3 Verification runner.
- **Strict Read-Only Safety Guarantee:**
  - The impact analyzer and migration planner operates **strictly read-only** in memory.
  - Never edits code files, modifies `package.json`, installs/uninstalls dependencies, mutates lockfiles, executes migration scripts, or performs git operations.

### Milestone 5: Controlled Modernization (Current)

- **Answers the Core Question:**
  - _"How do I safely and deterministically apply approved modernization changes with complete reviewability and guaranteed rollback recovery?"_
- **Controlled, Human-Approved Change Pipeline:**
  - **Deterministic ChangeSet Proposal:** Consumes selected modernization targets and impact analysis to generate exact, reviewable changesets (`ChangeSet`).
  - **Zero Autonomous Modifications:** No AI agents, no autonomous code rewriting, no silent file modifications. Every change requires explicit user approval (`review_required`).
  - **Unified Diff Generation:** Computes line-by-line unified diffs with context lines, displaying exact before-and-after views for human review.
  - **Content Hashing:** Calculates cryptographic SHA-256 digests (`originalContentHash` and `resultingContentHash`) for all target files to guarantee exact byte-level verification.
- **Supported Change Operations:**
  - `dependency_version_update`: Updates target package and coupled companion packages in `package.json` (e.g., `react`, `react-dom`, `@types/react`).
  - `manifest_dependency_add`: Adds replacement package to manifest.
  - `manifest_dependency_remove`: Removes deprecated package from manifest.
  - Runtime upgrades: Modifies `engines.node` specification in `package.json`.
  - Unsupported targets (e.g. undeclared packages or complex refactors) are explicitly marked `unsupported` with clear reasons.
- **Defensive Execution & Stale-File Protection:**
  - Validates pre-execution file hashes against expected hashes. If any file changed externally after proposal generation, the transaction immediately aborts without modifying any files.
  - Performs atomic file writes with automatic rollback if any file write fails.
  - Enforces strict path security, rejecting directory traversal (`..`), absolute paths, or escaping project root.
- **Safe Recovery & Rollback Records:**
  - Saves full pre-modification file contents and hashes outside the project repository in application user data (`userData/recovery-records/<id>.json`).
  - One-click rollback restores exact pre-modernization state, refusing to overwrite files if they were externally modified after application.
- **Seamless Milestone 3 Verification Handoff:**
  - Once changes are applied, marks candidate state as `READY_FOR_VERIFICATION` and routes directly to the Milestone 3 Verification runner to compare candidate behavior against the immutable baseline.
- **Lockfile & Terminal Policy:**
  - Displays explicit lockfile notices advising users to run their package manager's installation command according to their team's security policy.
  - Does NOT run `npm install` automatically or chain arbitrary shell commands.

## Project Structure

```
modernization-engine/
├── electron-builder.yml       # Packaging and distribution configuration
├── electron.vite.config.ts    # Build configuration for main, preload, and renderer
├── package.json               # Scripts, dependencies, and metadata
├── tsconfig.json              # TypeScript root configuration
├── tsconfig.node.json         # TypeScript config for main & preload (Node.js)
├── tsconfig.web.json          # TypeScript config for renderer (DOM/Web)
├── build/                     # App packaging icons and metadata
├── resources/                 # Application runtime assets
├── test/                      # Unit tests using Node.js built-in test runner
│   ├── projectScanner.test.ts
│   ├── compatibilityAnalysis.test.ts
│   ├── verificationEngine.test.ts
│   ├── migrationPlanner.test.ts
│   └── changeExecution.test.ts
└── src/
    ├── main/                  # Electron main process
    │   ├── index.ts           # App lifecycle, IPC validation, window management
    │   └── services/
    │       ├── projectScanner.ts         # Safe directory traversal & detection service
    │       ├── dependencyScanner.ts      # Dependency inventory & import graph builder
    │       ├── compatibilityRules.ts     # Deterministic compatibility rule engine
    │       ├── verificationDetector.ts   # Safe verification check detector
    │       ├── verificationRunner.ts     # Safe, bounded child process execution runner
    │       ├── verificationComparator.ts # Deterministic baseline vs candidate comparison
    │       ├── verificationStorage.ts    # Project-isolated immutable verification storage
    │       ├── migrationPlanner.ts       # Impact analysis & deterministic migration planner
    │       ├── changePlanner.ts          # Deterministic changeset proposal & diff generator
    │       └── changeExecutor.ts         # Atomic change executor & recovery rollback manager
    ├── preload/               # Secure contextBridge preload script & types
    │   ├── index.d.ts         # TypeScript contracts for window.api, Targets, & ChangeSets
    │   └── index.ts           # Restricted, frozen contextBridge exposure
    └── renderer/              # React frontend application
        ├── index.html         # HTML entry point with CSP
        └── src/
            ├── App.tsx        # Workspace, findings, verification, planner, & changeset pipeline UI
            ├── main.tsx       # React root mounting
            ├── env.d.ts
            └── assets/        # Visual styles, diff viewer, pipeline cards, and modal dialogs
```

## Available Scripts

- `npm run dev`: Launch the desktop application in development mode with HMR.
- `npm run test`: Run unit tests using Node's native test runner.
- `npm run build`: Typecheck and produce production bundles in `out/`.
- `npm run start`: Preview the built production application.
- `npm run typecheck`: Run TypeScript compiler checks for both Node and Web targets.
- `npm run lint`: Lint source files using ESLint.
- `npm run format`: Format code using Prettier.
