// Synthetic local-only conversation using the application's actual prompt builder.
// Inspect the transcript: passing transport checks is not a quality judgment.
// Includes real reply parsing/revision, but bypasses provider transport and memory storage.
import { createServer } from "vite";
import { mkdir, writeFile } from "node:fs/promises";

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};
const server = await createServer({ configFile: false, server: { middlewareMode: true } });
const turns = [
  "Сегодня переслушал старый альбом, который любил в школе.",
  "Метеора. Сразу вспомнил дорогу домой в наушниках.",
  "Да, особенно Numb. Но не хочу сейчас разбирать тексты, просто настроение такое.",
  "Ты как-то сразу хочешь объяснить. Давай просто поболтаем.",
  "У меня был смешной плеер, который выключался от холода.",
  "Назовём его музыкальной картошкой.",
  "Кстати, терпеть не могу изюм в выпечке.",
  "А вот корицу обожаю.",
  "Ладно, сменим тему. Во сне я был котом-бухгалтером.",
  "Я считал банки тунца и всех увольнял.",
  "Теперь ты придумай продолжение этой нелепицы.",
  "Ха, увольнять надо было калькулятор.",
  "Сегодня немного грустно, но советы сейчас не нужны.",
  "Наверное, просто устал от людей.",
  "Спасибо, уже легче от того, что можно просто это сказать.",
  "Как ты относишься к дождю в играх?",
  "Я люблю идти пешком в Skyrim под дождём и ничего не делать.",
  "Только не превращай прогулку в квест.",
  "Помнишь, как мы назвали мой старый плеер?",
  "Да, музыкальная картошка!",
  "Не надо каждый раз её вспоминать, пусть останется нашей шуткой к месту.",
  "Теперь я передумал насчёт корицы: в кофе она мне не нравится, только в булочках.",
  "Что ты поняла про корицу?",
  "А с изюмом мы всё ещё враги.",
  "Просто сижу у окна.",
  "За окном ворона ругается с пакетом.",
  "Ставлю на ворону.",
  "Пакет победил, улетел. Драматичный финал.",
  "Ну всё, пойду пить чай. Не надо ставить мне задачу на это.",
  "Пока, Ари.",
];

try {
  const { buildMessages } = await server.ssrLoadModule("/src/character/promptBuilder.ts");
  const { classifyResponseMode } = await server.ssrLoadModule("/src/character/responseModes.ts");
  const { defaultSettings } = await server.ssrLoadModule("/src/settings/appSettings.ts");
  const { runReplyRevisionPipeline } = await server.ssrLoadModule("/src/app/replyRevisionPipeline.ts");
  const model = process.env.OLLAMA_MODEL ?? defaultSettings.model;
  const history = [];
  const report = { model, startedAt: new Date().toISOString(), scope: "actual prompt builder + replyRevisionPipeline + synthetic history; no provider transport, retrieval, persistence or UI simulation", turns: [] };
  await mkdir(".agents/evals", { recursive: true });
  async function generate(messages) {
    const response = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, stream: false, think: false,
        options: { temperature: 0.6, seed: 42, num_predict: 220, num_ctx: 8192 } }),
      signal: AbortSignal.timeout(180000),
    });
    const result = await response.json();
    if (!response.ok || !result.message?.content) throw new Error(result.error ?? "Missing reply");
    return result.message.content;
  }
  for (const [index, content] of turns.entries()) {
    history.push({ role: "user", content });
    const responseMode = classifyResponseMode({ message: content });
    const runtimeContext = { responseMode };
    const memoryEvidence = history.slice(0, -1).filter(item => item.role === "user").map(item => item.content);
    const raw = await generate(buildMessages(history, runtimeContext));
    let corrections = 0;
    const { processed } = await runReplyRevisionPipeline({
      reply: raw, fittedHistory: history, runtimeContext,
      processReplyOptions: {
        responseMode, proactive: false, userAskedQuestion: /[?？]/u.test(content),
        validationContext: { hasVision: false, hasMemory: memoryEvidence.length > 0, memoryEvidence, hasRag: false },
        recentAssistantReplies: history.filter(item => item.role === "assistant").slice(-4).map(item => item.content),
      },
      settings: { ...defaultSettings, model }, ollamaOnline: true,
      activeWindow: null, responseMode, proactive: false,
      runStream: async messages => { corrections++; return generate(messages); },
      clearVisibleStreamDraft: async () => {},
      logError: (message, error) => console.error(message, String(error)),
      ariLog: () => {},
    });
    history.push({ role: "assistant", content: processed.content });
    report.turns.push({ user: content, raw, ari: processed.content, emotion: processed.emotion, validation: processed.validation, corrections });
    await writeFile(".agents/evals/companion-revision.json", JSON.stringify(report, null, 2));
    console.log(`turn ${index + 1}/${turns.length} (${corrections} corrections): ${processed.content.replace(/\s+/g, " ")}`);
  }
} finally {
  await server.close();
}
