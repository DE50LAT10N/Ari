# Development

## Scripts (`package.json`)

| Script | Command | Purpose |
|--------|---------|---------|
| `dev` | `node scripts/run-agent-services.mjs --dev` | Tool services + frontend dev server |
| `services` | `node scripts/run-agent-services.mjs` | Local memory, productivity and gateway |
| `test:agent` | Vitest + Node HTTP tests | Agent protocol and independent services |
| `test:agent-ui` | Isolated Edge | New chat and planner with synthetic model |
| `eval:agent` | Ollama + isolated services | Live synthetic agent scenes |
| `tauri dev` | `tauri dev` | Full desktop app (use this for Ari) |
| `build` | `tsc && vite build` | Typecheck + production bundle |
| `preview` | `vite preview` | Preview production build |
| `test:unit` | vitest + unit scripts + sprite validation | Unit tests (134+ vitest) |
| `test:character` | Ollama character regression | Optional LLM tests |
| `test:retrieval` | retrieval eval script | Lexical recall suite |
| `smoke` | smoke-check.mjs | Version + build + unit smoke |
| `qa:acceptance` | qa-acceptance.mjs | Automated proactive/signal QA gates |
| `simulate:advisor` | advisorSimulation.test.ts | Advisor angle + package report |
| `validate:sprites` | sprite asset validation | 18 emotions + 2 states |
| `generate-assets` | placeholder sprite generator | Dev assets |
| `fetch-gigachat-certs` | GigaChat CA fetch | TLS setup |
| `tauri build` | Production Tauri build | Windows installer |

## Test suites (`tests/`)

Optional local companion conversation evaluation: `node scripts/eval-companion.mjs`
uses the installed Ollama model (override with `OLLAMA_MODEL`), the real prompt
builder, emotion parsing and reply revision pipeline across 30 synthetic turns.
The transcript is written to `.agents/evals/companion-revision.json`. It does not
simulate provider transport, memory persistence/retrieval, UI or the full app.
Review content and remaining validation issues manually; successful completion
of the script is not a conversational-quality pass.

`node scripts/eval-memory-storage.mjs` runs actual memory modules against real
IndexedDB/localStorage in an isolated headless Edge profile under `.agents/evals/`.
Set `EDGE_PATH` if Edge is installed elsewhere. The script uses synthetic facts,
does not open the user's browser profile or Ari data, and writes
`.agents/evals/memory-storage.json`. Checks cover read-only recall, corrections,
unrelated/context-specific preferences, batched duplicates and callback rotation.
Embedding transport and app UI are outside this check.
The storage suite also covers quote/message-id provenance, repeated-source
idempotence, manual edits, fact restore, legacy records, inbox confirmation,
episode/open-loop sources and conversation-state replay after loading history.
The storage suite also covers quote/message-id provenance, repeated-source
idempotence, manual edits, fact restore, legacy records, inbox confirmation,
episode/open-loop sources and conversation-state replay after loading history.

Add `--live` to the storage evaluation to exercise actual local Ollama JSON
extraction, memory policy, IndexedDB persistence, retrieval, streaming chat and
reply revision together. A test-only Vite adapter replaces Tauri HTTP with a
loopback proxy; only Ollama chat requests are allowed, embeddings remain off.
Results: `.agents/evals/memory-storage-live.json`.
This live test also verifies that an explicit remember request survives memory
policy and that the generated reply passes the real revision pipeline. Native
Tauri HTTP itself remains outside the browser check.

`node scripts/eval-companion-style.mjs` compares six identical synthetic dialogue
contexts with/without the style examples at fixed model/seed/settings. Results
are descriptive (`.agents/evals/companion-style-paired.json`), not an automatic
claim that style quality has passed.
Add `--sampling` to compare inherited model settings with a restrained presence/
repetition-penalty variant at identical prompts. This changes only the evaluation
request, not app settings. Report: `.agents/evals/companion-sampling-paired.json`.

`node scripts/eval-memory-storage.mjs` runs actual memory modules against real
IndexedDB/localStorage in an isolated headless Edge profile under `.agents/evals/`.
Set `EDGE_PATH` if Edge is installed elsewhere. The script uses synthetic facts,
does not open the user's browser profile or Ari data, and writes
`.agents/evals/memory-storage.json`. Checks cover read-only recall, corrections,
unrelated/context-specific preferences, batched duplicates and callback rotation.
Embedding transport and app UI are outside this check.

| File | Covers |
|------|--------|
| `taskStore.test.ts` | Task CRUD, due, snooze |
| `taskMigration.test.ts` | Legacy → unified store |
| `taskChatParse.test.ts` | Natural language task commands |
| `initiativeScoring.test.ts` | Local initiative scoring |
| `initiativeContext.test.ts` | Proactive package, anchor, liveliness |
| `advisorSimulation.test.ts` | Advisor angles, cadence, package prompts |
| `advisorEngine.test.ts` | Advisor angles and conversation topics |
| `proactiveLoop.test.ts` | Proactive loop scoring and gates |
| `interruptibility.test.ts` | Distraction nudge during focus+pomodoro |
| `scenarioEngine.test.ts` | Scenario cooldown post-send |
| `initiativeFlow.test.ts` | Interruptibility + tasks |
| `characterDepth.test.ts` | Scenarios, idle, mood, caps |
| `characterVoice.test.ts` | Feminine grammar + assistant-tone validation |
| `proactiveBridge.test.ts` | App → ChatPanel proactive queue |
| `capabilities.test.ts` | Capabilities overview command |
| `retrievalRecall.test.ts` | Lexical recall |
| `rerank.test.ts` | MMR |
| `ivfIndex.test.ts` | IVF search |
| `memoryScoring.test.ts` | Tokenize, mixed recall |
| `contextBudget.test.ts` | History trim |
| `liveliness.test.ts` | Presence/attention |
| `promptSafety.test.ts` | Injection wrap |
| `userIntent.test.ts` | Intent rules |
| `liveTools.test.ts` | Web tools |
| `visionConfig.test.ts` | Vision routing |
| `emotionAssets.test.ts` | Sprite paths |

Run all unit tests:

```powershell
npm run test:unit
npm run test:retrieval
npm run smoke
npm run qa:acceptance
```

## Project layout

```
desktop-character/
  src/           Application source
  src-tauri/     Rust Tauri backend
  tests/         Vitest suites
  scripts/       Build/test helpers
  public/        Static assets (sprites)
  docs/          Full documentation
```

## Release and signing

1. Align version in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`.
2. Run `npm run smoke`, `npm run qa:acceptance`, and `npm run test:retrieval`.
3. Run the relevant scenarios from [MANUAL_QA_CHECKLIST.md](MANUAL_QA_CHECKLIST.md),
   including window resizing, task board, providers, privacy controls, and vision.
4. Fully restart `npm run tauri dev` after changing Tauri capabilities or native
   commands.
5. Build the installer with `npm run tauri build -- --bundles nsis`.
6. Verify the installer on a clean Windows user profile.
7. Sign the installer and publish the artifacts.
8. Keep the auto-updater disabled until a real Tauri updater key pair and signed
   `latest.json` are configured. Never publish a release with placeholder keys.

Installation and local build instructions live in [INSTALLATION.md](INSTALLATION.md).

## Sprite validation

`validate:sprites` ensures emotion/state PNG sets under `public/characters/ari/` match expected names. Run after asset changes.

## Logging

Application logs: Tauri app-data directory, rotating (5 × 1 MB). Open from Settings → About.

## Contributing notes

- Settings changes: update `defaultSettings`, `docs/CONFIGURATION.md`, and `capabilitiesOverview.ts` if user-visible.
- New chat commands: `chatCommands.ts` / `taskChatParse.ts`, `commandCharacterWrap.ts`, `docs/COMMANDS.md`, tests.
- Initiative/memory changes: update `docs/ML.md` and `docs/METRICS.md` constants tables.

Проверки компаньона: npm run test:companion (30 синтетических сцен), npm run eval:companion (Ollama), npm run test:companion-ui (изолированный Edge и настоящий UI). Форматы реальных экспортов, --input/--compare и ограничения: [DIALOGUE_LEARNING.md](DIALOGUE_LEARNING.md).
