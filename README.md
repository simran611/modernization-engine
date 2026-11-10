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

### Milestone 3: Baseline Capture & Behavioral Verification (Current)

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
│   └── verificationEngine.test.ts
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
    │       └── verificationStorage.ts    # Project-isolated immutable verification storage
    ├── preload/               # Secure contextBridge preload script & types
    │   ├── index.d.ts         # TypeScript contracts for window.api, Baselines, & Verifications
    │   └── index.ts           # Restricted, frozen contextBridge exposure
    └── renderer/              # React frontend application
        ├── index.html         # HTML entry point with CSP
        └── src/
            ├── App.tsx        # Project workspace, findings, and verification pipeline UI
            ├── main.tsx       # React root mounting
            ├── env.d.ts
            └── assets/        # Visual styles, pipeline cards, and modal dialogs
```

## Available Scripts

- `npm run dev`: Launch the desktop application in development mode with HMR.
- `npm run test`: Run unit tests using Node's native test runner.
- `npm run build`: Typecheck and produce production bundles in `out/`.
- `npm run start`: Preview the built production application.
- `npm run typecheck`: Run TypeScript compiler checks for both Node and Web targets.
- `npm run lint`: Lint source files using ESLint.
- `npm run format`: Format code using Prettier.
