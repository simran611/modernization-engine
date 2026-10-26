# Modernization Engine

A local-first desktop application for software modernization and migration verification.

## Technology Stack

- **Desktop Framework:** Electron
- **UI Layer:** React 19 + TypeScript
- **Build & Dev Tooling:** electron-vite + Vite 8
- **Platform:** Windows, macOS, Linux
- **Local Persistence:** SQLite (planned for local migration history)

## Architecture & Security Model

- **Main Process (`src/main`):** Coordinates Electron lifecycle, native window management, external URL routing, and privileged OS capabilities. Node integration is completely disabled in the UI window and strict sandboxing is enforced.
- **Preload Bridge (`src/preload`):** Implements an isolated, restricted API bridge (`window.api`) using Electron's `contextBridge`. Arbitrary IPC listeners/emitters are withheld to protect against unauthorized renderer access.
- **Renderer (`src/renderer`):** A React 19 + TypeScript frontend with a strict Content Security Policy (`CSP`), communicating with the main process solely through the strongly-typed `window.api` contract.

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
└── src/
    ├── main/                  # Electron main process entry point
    │   └── index.ts
    ├── preload/               # Secure contextBridge preload script & types
    │   ├── index.d.ts
    │   └── index.ts
    └── renderer/              # React frontend application
        ├── index.html
        └── src/
            ├── App.tsx
            ├── main.tsx
            ├── env.d.ts
            └── assets/
```

## Available Scripts

- `npm run dev`: Launch the desktop application in development mode with HMR.
- `npm run build`: Typecheck and produce production bundles in `out/`.
- `npm run start`: Preview the built production application.
- `npm run typecheck`: Run TypeScript compiler checks for both Node and Web targets.
- `npm run lint`: Lint source files using ESLint.
- `npm run format`: Format code using Prettier.
