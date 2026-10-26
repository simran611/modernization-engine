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

### Milestone 1: Safe Local Project Selection & Detection (Current)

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
│   └── projectScanner.test.ts
└── src/
    ├── main/                  # Electron main process
    │   ├── index.ts           # App lifecycle, IPC validation, window management
    │   └── services/
    │       └── projectScanner.ts # Safe directory traversal & detection service
    ├── preload/               # Secure contextBridge preload script & types
    │   ├── index.d.ts         # TypeScript contracts for window.api and ProjectSummary
    │   └── index.ts           # Restricted, frozen contextBridge exposure
    └── renderer/              # React frontend application
        ├── index.html         # HTML entry point with CSP
        └── src/
            ├── App.tsx        # Project workspace UI, summaries, and diagnostics
            ├── main.tsx       # React root mounting
            ├── env.d.ts
            └── assets/        # Visual styles and SVG assets
```

## Available Scripts

- `npm run dev`: Launch the desktop application in development mode with HMR.
- `npm run test`: Run unit tests for project scanning and detection using Node's native test runner.
- `npm run build`: Typecheck and produce production bundles in `out/`.
- `npm run start`: Preview the built production application.
- `npm run typecheck`: Run TypeScript compiler checks for both Node and Web targets.
- `npm run lint`: Lint source files using ESLint.
- `npm run format`: Format code using Prettier.
