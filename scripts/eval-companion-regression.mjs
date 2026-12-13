// Dry run checks routing and context contracts. --live generates local Ollama replies.
// Quality markers are review hints, never a substitute for human judgment.
import { createServer } from "vite";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const args = process.argv.slice(2);
const argument = key => args.includes(key) ? args[args.indexOf(key) + 1] : undefined;
const live = args.includes("--live");
const inputPath = argument("--input") ?? "evals/companion-regression.json";
const suite = JSON.parse(await readFile(inputPath, "utf8"));
if (!Array.isArray(suite.scenes)) throw new Error("Expected a scenes array");
const values = new Map();
globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
const server = await createServer({ configFile: false, cacheDir: ".agents/evals/vite-regression-cache", optimizeDeps: { entries: [], noDiscovery: true }, server: { middlewareMode: true } });
try {
  const { buildRecallPlan, selectRecallContext } = await server.ssrLoadModule("/src/memory/recallPlan.ts");
  const { deriveConversationState, describeConversationState } = await server.ssrLoadModule("/src/chat/conversationState.ts");
  const { buildMessages } = await server.ssrLoadModule("/src/character/promptBuilder.ts");
  const { classifyResponseMode } = await server.ssrLoadModule("/src/character/responseModes.ts");
  const { describeCompanionCanon } = await server.ssrLoadModule("/src/character/companionCanon.ts");
  const { dialogueQualityMarkers } = await server.ssrLoadModule("/src/evaluation/dialogueReviews.ts");
  const { runReplyRevisionPipeline } = await server.ssrLoadModule("/src/app/replyRevisionPipeline.ts");
  const { defaultSettings } = await server.ssrLoadModule("/src/settings/appSettings.ts");
  const model = process.env.OLLAMA_MODEL ?? defaultSettings.model;
  const report = { schemaVersion: 1, source: suite.source, model: live ? model : null, live, inputPath,
    limitations: "Synthetic fixtures and human-reviewed real scenes are distinguished. Markers flag review candidates, not semantic quality passes. Native UI/HTTP and embeddings are not simulated.", scenes: [] };
  const generate = async messages => {
    const response = await fetch("http://127.0.0.1:11434/api/chat", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, stream: false, think: false, options: { temperature: 0.6, seed: 42, num_ctx: 8192, num_predict: 240 } }), signal: AbortSignal.timeout(180000) });
    const result = await response.json();
    if (!response.ok || !result.message?.content) throw new Error(result.error ?? "Missing model reply");
    return result.message.content;
  };
  for (const scene of suite.scenes) {
    if ((scene.source === "user_review" || suite.source === "user_review") && !scene.privacyReviewed) throw new Error("Real scenes require manual privacy review before evaluation");
    const saved = scene.messages ?? [];
    const finalIndex = saved.map(message => message.role).lastIndexOf("assistant");
    const history = scene.user ? [...scene.history ?? [], { role: "user", content: scene.user }] : saved.slice(0, finalIndex);
    const user = [...history].reverse().find(message => message.role === "user")?.content ?? "";
    const state = deriveConversationState(history);
    const plan = buildRecallPlan({ message: user, history: history.slice(state.topicStart), proactive: scene.proactive });
    if (scene.purpose) assert.equal(plan.purpose, scene.purpose, scene.id);
    if (scene.noAdvice) assert.equal(state.noAdvice, true, scene.id);
    if (scene.releasedTask) assert.equal(state.releasedTask, true, scene.id);
    const selected = selectRecallContext(plan, { facts: (scene.facts ?? []).map((text, index) => ({ id: String(index), text, importance: "useful", confidence: 1, source: "manual", createdAt: 1, updatedAt: 1, lastSeenAt: 1 })),
      summaries: [], episodes: [], openLoops: [] });
    const responseMode = classifyResponseMode({ message: user, proactive: scene.proactive });
    const recallRequested = ["answer", "shared_history"].includes(plan.purpose);
    const hasRecallEvidence = selected.facts.length > 0 || history.slice(0, -1).some(message => message.role === "user" && /(?:называ|зовут|придумали|люблю|предпочитаю)/iu.test(message.content));
    const context = { responseMode, recallRequested, userFacts: selected.facts.map(fact => fact.text), conversationState: describeConversationState(state), conversationNoAdvice: state.noAdvice, companionCanon: describeCompanionCanon(user) };
    const item = { id: scene.id, source: scene.source ?? suite.source, purpose: plan.purpose, rationale: plan.rationale, rubric: scene.rubric, humanScores: scene.scores,
      baselineReply: saved[finalIndex]?.content, selectedFacts: selected.facts.map(fact => fact.id) };
    if (live) {
      const raw = await generate(buildMessages(history, context));
      const { processed } = await runReplyRevisionPipeline({ reply: raw, fittedHistory: history, runtimeContext: context,
        processReplyOptions: { responseMode, userAskedQuestion: /[?？]/u.test(user), validationContext: { recallRequested, hasRecallEvidence, hasVision: false, hasRag: false, hasMemory: selected.facts.length > 0, memoryEvidence: selected.facts.map(fact => fact.text) } },
        settings: defaultSettings, ollamaOnline: true, activeWindow: null, responseMode, proactive: false, runStream: generate,
        clearVisibleStreamDraft: async () => {}, logError: (message, error) => console.error(message, String(error)), ariLog: () => {} });
      item.reply = processed.content; item.validation = processed.validation; item.markers = dialogueQualityMarkers(user, processed.content);
      item.missingGroundingMarkers = (scene.mustMention ?? []).filter(marker => !processed.content.toLocaleLowerCase("ru").includes(marker.toLocaleLowerCase("ru")));
      if (item.baselineReply) item.baselineMarkers = dialogueQualityMarkers(user, item.baselineReply);
    }
    report.scenes.push(item);
    await mkdir(".agents/evals", { recursive: true });
    await writeFile(`.agents/evals/companion-regression-${live ? "live" : "dry"}.json`, JSON.stringify(report, null, 2));
    console.log(`${scene.id}: ${plan.purpose}${live ? ` — ${item.reply}` : " — routing checked"}`);
  }
  const comparisonPath = argument("--compare");
  if (comparisonPath) {
    const previous = JSON.parse(await readFile(comparisonPath, "utf8"));
    const pairs = report.scenes.map(scene => ({ scene, before: previous.scenes?.find(item => item.id === scene.id) })).filter(pair => pair.before);
    const count = (scenes, marker) => scenes.filter(scene => scene.markers?.[marker]).length;
    for (const marker of ["possibleUnwantedAdvice", "serviceOpening", "metaphorLead"]) console.log(`${marker}: ${count(pairs.map(pair => pair.before), marker)} -> ${count(pairs.map(pair => pair.scene), marker)}`);
    console.log("These counts are review hints, not a quality verdict.");
  }
  console.log(`${report.scenes.length} scenes processed (${suite.source}).`);
} finally { await server.close(); }
