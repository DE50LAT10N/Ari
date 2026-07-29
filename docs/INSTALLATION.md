# Installation and launch

Ari is currently packaged as a Windows desktop application. This page covers
running the project from source, selecting an AI provider, and building an NSIS
installer.

## Prerequisites

Install:

- Git;
- Node.js 20+ LTS;
- Rust stable via `rustup`;
- Microsoft WebView2 Runtime if it is not already present;
- Ollama if you want to run models locally.

Restart PowerShell after installing Node.js or Rust so `node`, `npm`, `cargo`,
and `rustc` are available on `PATH`.

## Clone and install dependencies

```powershell
git clone <REPOSITORY_URL> ari-desktop-character
cd ari-desktop-character
npm ci
```

## Run from source

The full desktop application, including the Rust backend, is started with:

```powershell
npm run tauri dev
```

`npm run dev` starts only the Vite frontend and is mainly useful for isolated UI
work.

## Choose an AI provider

### Local Ollama

Install Ollama, pull a model, and leave **Ollama** selected in Ari settings. The
default endpoint is `http://127.0.0.1:11434`.

The current default chat bundle can be started with:

```powershell
ollama run hf.co/Qwen/Qwen3-14B-GGUF:Q5_K_M
```

Suggested roles for a machine with approximately 16 GB of VRAM:

| Role | Suggested model |
|---|---|
| Main chat | `hf.co/Qwen/Qwen3-14B-GGUF:Q5_K_M` |
| Vision | `qwen2.5vl:7b` |
| Local RAG embeddings | `embeddinggemma` |

Avoid keeping a large text model and a vision model loaded simultaneously if
GPU memory is limited.

### GigaChat API

Select **GigaChat API** in settings and save the Authorization key through the
application UI. Do not put credentials in `.env`, source files, documentation,
screenshots, or Git commits.

On Windows the key is protected with DPAPI and stored in Ari's app-data
directory. It is not stored in browser `localStorage` or exported in backups.

Typical model routing:

| Role | Model |
|---|---|
| Chat, memory, initiative | `GigaChat-2-Pro` |
| Vision | `GigaChat-2-Pro` |
| RAG embeddings | `EmbeddingsGigaR` |

See the [GigaChat REST API documentation](https://developers.sber.ru/docs/ru/gigachat/api/reference/rest/gigachat-api)
and the complete [Ari configuration reference](CONFIGURATION.md).

## Cyrillic Windows paths

If Ollama has problems with a Windows username or model path containing
Cyrillic characters, configure an ASCII-only model directory:

```powershell
setx OLLAMA_MODELS "<OLLAMA_MODELS_DIR>"
setx OLLAMA_ORIGINS "http://tauri.localhost,https://tauri.localhost,http://localhost:1420,http://127.0.0.1:1420"
```

Restart Ollama after changing these variables. `OLLAMA_ORIGINS` also resolves
HTTP 403 responses caused by requests from the Tauri development origin.

## Build

Create the frontend production bundle:

```powershell
npm run build
```

Build the Windows NSIS installer:

```powershell
npm run tauri build -- --bundles nsis
```

The installer is written to:

```text
src-tauri/target/release/bundle/nsis
```

For release checks and signing, continue with [Development](DEVELOPMENT.md#release-and-signing).

## VS Code extension

Compile the IDE Advisor client:

```powershell
npm ci --prefix ide-extensions/vscode
npm run ide:compile
```

Open `ide-extensions/vscode` in VS Code and run the **Run Ari IDE Advisor** launch
configuration. Pairing and per-source sharing controls are documented in
[IDE Bridge](IDE_BRIDGE.md#run-the-vs-code-client).
