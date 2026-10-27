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

### Milestone 2: Dependency Inventory & Evidence-Based Compatibility Risk Analysis (Current)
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
│   └── compatibilityAnalysis.test.ts
└── src/
    ├── main/                  # Electron main process
    │   ├── index.ts           # App lifecycle, IPC validation, window management
    │   └── services/
    │       ├── projectScanner.ts     # Safe directory traversal & detection service
    │       ├── dependencyScanner.ts  # Dependency inventory & import graph builder
    │       └── compatibilityRules.ts # Deterministic compatibility rule engine
    ├── preload/               # Secure contextBridge preload script & types
    │   ├── index.d.ts         # TypeScript contracts for window.api, ProjectSummary, & Findings
    │   └── index.ts           # Restricted, frozen contextBridge exposure
    └── renderer/              # React frontend application
        ├── index.html         # HTML entry point with CSP
        └── src/
            ├── App.tsx        # Project workspace, dependency inventory, and findings UI
            ├── main.tsx       # React root mounting
            ├── env.d.ts
            └── assets/        # Visual styles and SVG assets
```

## Available Scripts

- `npm run dev`: Launch the desktop application in development mode with HMR.
- `npm run test`: Run unit tests using Node's native test runner.
- `npm run build`: Typecheck and produce production bundles in `out/`.
- `npm run start`: Preview the built production application.
- `npm run typecheck`: Run TypeScript compiler checks for both Node and Web targets.
- `npm run lint`: Lint source files using ESLint.
- `npm run format`: Format code using Prettier.
