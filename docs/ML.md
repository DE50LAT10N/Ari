# ML and AI techniques

Основной путь принятия решений теперь описан в [AGENT_SERVICES.md](AGENT_SERVICES.md):
одна модель выбирает инструменты, приоритеты и связи памяти, инициативы и манеру.
Прежние локальные классификаторы и коэффициенты ниже сохранены как legacy-код
и не управляют новым чатом.

Reference implementation paths under `src/`.

## Retrieval pipeline

1. **Embed query** — `embedQueryCached` (`llm/embeddingCache.ts`); TTL from `embeddingQueryCacheTtlSec`.
2. **Search** — cosine similarity; linear scan or IVF when ≥500 vectors (`memory/ivfIndex.ts`: 32 buckets, 4 probes, 8 k-means iterations).
3. **Score** — hybrid lexical + semantic (`memory/memoryScoring.ts`):

   `mixedRecallScore = w_lex * norm(lexical/3) + w_sem * cosine`

   Defaults: 0.4 / 0.6 (`recallLexicalWeight`, `recallSemanticWeight`).

4. **Rerank** — MMR λ=0.7 (`memory/rerank.ts`); optional LLM listwise rerank for RAG (`memory/llmRerank.ts`, gate in `shouldLlmRerank.ts`).
5. **Orchestration** — `applyRetrievalRerank` (`memory/retrievalRerank.ts`); telemetry in `retrievalTelemetry.ts`.

### Fact ranking (userMemory)

Retrieval does not change `lastSeenAt` (source confirmation) or `updatedAt`.
Selecting candidates is read-only, including background initiative lookups.
Explicit `markFactsRecalled` records only optional `lastRetrievedAt`, which does
not contribute to freshness or ordering. Old builds may already have refreshed
historical confirmation dates; these cannot be reconstructed automatically.

Retrieval does not change `lastSeenAt` (source confirmation) or `updatedAt`.
Selecting candidates is read-only, including background initiative lookups.
Explicit `markFactsRecalled` records only optional `lastRetrievedAt`, which does
not contribute to freshness or ordering. Old builds may already have refreshed
historical confirmation dates; these cannot be reconstructed automatically.

```
score = recall×10 + importance×4 + confidence×2 + freshness + unconsolidated_bonus + 1/(index+1)
```

Filter: `recall ≥ memoryRelevanceFloor` OR `lexical ≥ 0.5`.

### Episode ranking (episodicMemory)

Top 6 by mixed recall + freshness + position tie-break.

## Adaptive initiative

**Rule gate** (`initiativeScoring.ts` → `scoreInitiativeLocally`):

- Risk from scene, daily cap, ignored count, recent activity.
- Value from regex on description, open loops, intent.
- Allow if `rank(value) - rank(risk) > -riskTolerance + moodBias`.

**Online logistic regression** (when `adaptiveInitiativeEnabled`):

```
P(engage) = sigmoid(bias + Σ wᵢ·xᵢ)
allow if P > 0.5
```

SGD update: `η=0.08`, weight clip ±2.5. Labels: user reply = positive; pending expire (15 min) = negative.

**LLM gate** (`initiativeGate.ts`): borderline cases ask JSON `{shouldSend, topic}`.

**Per-kind daily caps** (`initiativeConfig.ts` → `dailyInitiativeKindCap`).

**Relevance ranker** (`relevanceRanker.ts`):

- Scores `try_advice`, `try_smalltalk`, `silent`, and concrete advice candidate kinds with logistic weights.
- Features: active tool family, structured clipboard, diagnostic/error signals, input friction, stuck score, query/task context, cadence skew, LLM availability.
- Advice candidates are reranked after heuristic planning, so the planner still creates safe options while the ranker learns which option is timely.
- Explicit feedback (`useful`, `miss`, `too_generic`, `not_now`) applies a full SGD update.
- Passive outcomes from `adviceOutcome.ts` (`resolved`, `helped`, `ignored`, `stale`, `interrupted`) apply a softer update weighted by confidence, so Ari adapts to real follow-up without overfitting on noisy context changes.
- Learned weights and recent training events are stored locally in `desktop-character.relevance-ranker.v1` and `desktop-character.relevance-ranker-events.v1`.

## Intent classification

Regex rules (`userIntent.ts`): `task_command`, `request_action`, `emotional_support`, `technical_help`, `feedback`, `question`, `smalltalk`. Highest weight wins; confidence = rule weight.

Used by: response modes, initiative features, LLM rerank gate, safe actions.

## Response modes

Priority cascade (`responseModes.ts`): vision → event regex → proactive kind map → proactive → intent map → fallback regex → `casual`.

When `proactive: true`, `proactiveKindToResponseMode(initiativeKind)` selects the tone:

| Initiative kind | Response mode |
|-----------------|---------------|
| `return_reaction` | `return_reaction` |
| `unfinished_thread`, `memory_callback` | `reminder` |
| `process_advice`, `screen_glance` | `technical_help` |
| `break_suggestion`, `distraction_nudge` | `emotional_support` |
| other proactive kinds | `idle_initiative` |

Modes affect system prompt instructions via `describeResponseMode`. Proactive liveliness hints come from `describeProactiveLiveliness` in `proactiveLiveliness.ts`.

## Mood and emotion

**Mood** (`mood.ts`): 3 axes [0,1]; exponential decay (~4h half-life); daily hash drift; interaction shifts (`click`, `return`, `chat_positive`, `ignored_initiative`, etc.).

**Mood engine** (`moodEngine/*`): config-driven coordinate vector (axes table), event→impact layer (reuses shift tables), deterministic decay+clamp update, and classification into existing 18 emotions and `MoodArchetype`. State persists in `desktop-character.ari-mood-engine.v2` while keeping legacy `desktop-character.ari-mood.v1` updated for compatibility.

**Emotion biasing** (`emotionPresentation.ts`): `biasEmotionByMood`, `softenEmotionForMood`, `fuseRelationshipMoodEmotion`.

**Anti-repeat** (`emotionHistory.ts`): last 4 emotions in prompt hint via `describeEmotionAntiRepeat`.

**Transitions** (`emotionTransitions.ts`): allowed paths between emotions; bridge timing.

## Memory extraction

Extracted quotes now persist through automatic saves, inbox confirmation and
conflict confirmation. `evidenceHistory` records user statements separately from
manual confirmation. For the same fact, reprocessing the same message id/quote
does not refresh confirmation time or confidence. Evidence histories are bounded
to eight entries; legacy records without evidence remain unknown-source.

Fact updates are resolved before approximate deduplication. Exact repeats merge;
opposite preferences without an explicit update go to the conflict inbox. Generic
words such as «пользователь» and «любит» cannot establish a shared subject.
Automatic replacement requires strong subject overlap (0.82); weaker matches
ask for confirmation. An update about cinnamon in coffee must not remove the
separate preference for cinnamon in buns or a music preference. Facts within
one extraction batch participate in subsequent deduplication/conflict checks.

Fact updates are resolved before approximate deduplication. Exact repeats merge;
opposite preferences without an explicit update go to the conflict inbox. Generic
words such as «пользователь» and «любит» cannot establish a shared subject.
Automatic replacement requires strong subject overlap (0.82); weaker matches
ask for confirmation. An update about cinnamon in coffee must not remove the
separate preference for cinnamon in buns or a music preference. Facts within
one extraction batch participate in subsequent deduplication/conflict checks.

Conversation postprocessing is triggered by user memory/intention/event signals,
not by Ari saying that something was decided or completed. Extracted facts must
include `evidence`, an exact quote present in the current user message; facts
without matching evidence are discarded. This validates provenance, not semantic
entailment: the extraction model must still ensure the quote supports the fact.
Ari's reply is context only. Episode and open-loop instructions likewise require
new user-confirmed events or intentions rather than Ari's suggestions.
Episodes and new open loops also require a matching user quote at parsing time;
legacy string-only loop candidates are discarded. Quote presence does not by
itself prove the extracted claim follows from the quote.
Extraction retains the user's language, negation, scope and explicit change
markers. Explicit «запомни» requests with a matching source quote can commit at
confidence >=0.78, rather than requiring the useful-fact background threshold
of 0.82. Missing quotes and low confidence still go to the inbox.
Resolved-loop candidates also require a user quote and a known existing id;
unquoted ids and unknown ids cannot close tasks through this extraction path.

Memory callback selection excludes the same normalized 120-character anchor for
24 hours after a nonempty proactive reply is delivered. Candidate selection does
not consume the cooldown. Other matching memories remain eligible; if none
match, silence is allowed instead of selecting an unrelated first task. This
cooldown applies only to unsolicited callbacks, not direct user recall requests.

Casual conversation permits specific curiosity questions without requiring a
task or next step. Proactive smalltalk keeps the same restriction on repetitive
or generic questions, while allowing interest in a concrete shared topic.
Reply validation preserves an occasional specific curiosity question. Two
question endings among the last four assistant replies trigger the casual
streak guard; generic solicitations remain independently checked. User turns
that survive history trimming count as recall evidence; assistant suggestions do
not establish facts about the user.

Lightweight conversation memory does not infer user approval or friction from
Ari's own generated emotion. Explicit user feedback provides these signals.
Self-memory records praise against the previous assistant reply, not the new
response generated after the praise; preference statements alone are not praise.

The current companion voice targets lively irony and light teasing, per the
user's chosen direction. Style examples are an aid, not a deterministic rewrite
of every reply; evaluate dialogue quality on the selected provider/model.

The current companion voice targets lively irony and light teasing, per the
user's chosen direction. Style examples are an aid, not a deterministic rewrite
of every reply; evaluate dialogue quality on the selected provider/model.

Reply emotion parsing and text cleanup share reasoning-prefix removal. Observed
provider aliases nostalgic/relaxed/skeptical/warm map to existing sprites; unknown
standalone emotion headers are removed from visible text. When coherent text
has no tag, the existing local emotion inference supplies the presentation
metadata without another generation. Empty or ungrounded content still fails
validation and can trigger correction.

The main system prompt now includes the core traits from characterCard and an
explicit Russian/informal-address rule. Social opinion questions and unsolicited
memory callbacks use casual mode rather than an explanatory/reminder mode.
Conversational-only style demonstrations in companionVoice.ts are explicitly
fictional examples, never user-memory evidence. They emphasize the selected
ironic, lively voice; emotional support has a separate quiet example.
When the context budget is tight, optional examples are omitted before dialogue
is truncated; the compact-runtime path also applies to ordinary conversation.
Brief social turns (24+ characters) can retrieve relevant personal context;
standalone technical questions and tiny acknowledgments keep their existing
gates. Preference extraction also recognizes «обожаю» and «терпеть не могу».

Conversation postprocessing is triggered by user memory/intention/event signals,
not by Ari saying that something was decided or completed. Extracted facts must
include `evidence`, an exact quote present in the current user message; facts
without matching evidence are discarded. This validates provenance, not semantic
entailment: the extraction model must still ensure the quote supports the fact.
Ari's reply is context only. Episode and open-loop instructions likewise require
new user-confirmed events or intentions rather than Ari's suggestions.

Casual conversation permits specific curiosity questions without requiring a
task or next step. Proactive smalltalk keeps the same restriction on repetitive
or generic questions, while allowing interest in a concrete shared topic.

- **Facts** (`memoryExtractor.ts`): post-reply JSON extraction; policy in `memoryPolicy.ts` (auto-commit if core/important + confidence ≥0.85).
- **Episodes** (`episodeExtractor.ts`): narrative + open loops + resolved IDs.
- **Consolidation** (`memoryConsolidator.ts`): at 100 facts → thematic summaries.
- **Conflict** (`memoryConflictResolver.ts`): token overlap + update markers → replace/merge/ask_user.

## Prompt engineering

- **Builder** (`promptBuilder.ts`): character card + runtime context blocks.
- **Safety** (`promptSafety.ts`): sanitize/wrap untrusted memory and RAG.
- **Validation** (`responseValidation.ts`): regex OOC checks (identity leak, false vision claims).
- **Pipeline** (`replyPipeline.ts`): process → retry with correction message → in-character fallback.
- **Trim** (`contextTrim.ts`, `contextBudget.ts`): fit history to token budget after prompt overhead.

## Vision

One-shot multimodal call (`visionClient.ts`); low temperature (0.2); redaction via prompt instruction only.

## Model routing

`resolveModel(task, settings)` (`modelRouter.ts`):

| Task | Model |
|------|-------|
| chat | main chat model |
| json, validator, initiativeGate | fastJsonModel or main |

## Code-grounded advice

When `adviceCodeReadingEnabled` is on and an active ProjectBinder is configured, proactive advice can read the current file from disk (sandboxed to the binder root, extension allowlist, 512 KB cap) and inject a bounded excerpt into the advice synthesis and prompt. This prevents advice that is based only on the filename/window title.
| memoryExtraction, summarization | memoryModel or main |
| vision | vision model |
| embedding | embedding model |

See [CONFIGURATION.md](CONFIGURATION.md) and [METRICS.md](METRICS.md).

Маршрутизация recallPlan, отбор разнообразных воспоминаний и проверка неподтверждённых воспоминаний описаны в [DIALOGUE_LEARNING.md](DIALOGUE_LEARNING.md).
