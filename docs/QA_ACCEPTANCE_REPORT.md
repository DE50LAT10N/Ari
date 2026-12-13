# Ari acceptance report

Generated: 2026-11-15T10:43:51.105Z

The primary runtime is AgentChatPanel → companionAgent → tool gateway → independent memory/productivity services.
Legacy keyword classifiers, local response fallbacks and proactive grace-period source patterns are not acceptance requirements for this runtime.

| Gate | Status | Verified scope |
|---|---|---|
| smoke | pass | Manifest versions, production build, complete unit suite and sprites |
| services | pass | Independent HTTP processes, idempotency, references, timestamps, autonomous events, restart and snapshots |
| agent-ui | pass | Real React chat/planner, synthetic model, HTTP tools, focus projection, ratings and ZIP export/reset/restore |

Detailed command output is saved locally under .agents/evals/qa-*.log.

The UI gate uses synthetic model responses. Live model traces are recorded separately by eval:agent; passing these gates is not a semantic score for every generated reply.

Manual checks still required: native Windows interactions and voice, GigaChat, installed NSIS application with separately deployed services, prolonged everyday use.
