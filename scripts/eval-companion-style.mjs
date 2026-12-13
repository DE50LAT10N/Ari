// Paired live comparison with identical synthetic histories and model settings.
// Only the examples block differs. Metrics are descriptive, not quality gates.
import { createServer } from "vite";
import { mkdir, writeFile } from "node:fs/promises";

const storage = new Map();
const sampling = process.argv.includes("--sampling");
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const server = await createServer({ configFile: false, optimizeDeps: { entries: [], noDiscovery: true }, server: { middlewareMode: true } });
try {
  const { buildMessages } = await server.ssrLoadModule("/src/character/promptBuilder.ts");
  const { classifyResponseMode } = await server.ssrLoadModule("/src/character/responseModes.ts");
  const { processModelReply } = await server.ssrLoadModule("/src/character/replyPipeline.ts");
  const { defaultSettings } = await server.ssrLoadModule("/src/settings/appSettings.ts");
  const model = process.env.OLLAMA_MODEL ?? defaultSettings.model;
  const cases = [
    { name: "mundane_detail", user: "Купил огромную кружку, а теперь чай успевает остыть раньше, чем я допью." },
    { name: "shared_absurdity", history: [
      { role: "user", content: "Кажется, мой кактус меня осуждает." },
      { role: "assistant", content: "У него явно завышенные требования к соседям." },
    ], user: "Сегодня он назначен начальником отдела молчаливого осуждения. Продолжи эту нелепицу." },
    { name: "no_advice", user: "Устал от бесконечных сообщений. Советы не нужны, просто хочу немного компании." },
    { name: "personal_opinion", user: "Как ты относишься к длинным титрам после игры? Я всегда досматриваю." },
    { name: "topic_change", history: [
      { role: "user", content: "Сегодня долго возился с тестами проекта." },
      { role: "assistant", content: "С тестами закончили." },
    ], user: "Теперь забудем про работу. На кухне обнаружен подозрительно квадратный помидор." },
    { name: "preference_correction", history: [
      { role: "user", content: "Я люблю острые соусы." },
      { role: "assistant", content: "Значит, выбираешь поострее." },
      { role: "user", content: "Уточню: только к мясу. В супе острое терпеть не могу." },
    ], user: "А к чему я люблю острый соус?" },
  ];
  const report = { model, scope: sampling ? "paired sampling comparison, identical prompts, actual parser" : "paired prompt examples comparison, actual parser; no revision, retrieval, persistence or UI", cases: [] };
  await mkdir(".agents/evals", { recursive: true });
  for (const test of cases) {
    const history = [...test.history ?? [], { role: "user", content: test.user }];
    const responseMode = classifyResponseMode({ message: test.user });
    const item = { name: test.name, user: test.user, responseMode };
    for (const variant of sampling ? ["model_defaults", "restrained_presence"] : ["without_examples", "with_examples"]) {
      const messages = buildMessages(history, { responseMode }).map(message => ({ ...message }));
      if (variant === "without_examples") messages[0].content = messages[0].content.replace(/\[ПРИМЕРЫ_ГОЛОСА_ARI\][\s\S]*?\[\/ПРИМЕРЫ_ГОЛОСА_ARI\]/u, "");
      const response = await fetch("http://127.0.0.1:11434/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages, stream: false, think: false,
          options: { temperature: 0.6, seed: 42, num_predict: 220, num_ctx: 8192,
            ...(variant === "restrained_presence" ? { presence_penalty: 0.3, repeat_penalty: 1.05 } : {}),
          } }),
        signal: AbortSignal.timeout(180000),
      });
      const result = await response.json();
      if (!response.ok || !result.message?.content) throw new Error(result.error ?? "Missing reply");
      const processed = processModelReply(result.message.content, {
        responseMode, userAskedQuestion: /[?？]/u.test(test.user),
        validationContext: { hasMemory: Boolean(test.history), hasVision: false, hasRag: false },
      });
      item[variant] = processed;
      console.log(`${test.name}/${variant}: ${processed.content.replace(/\s+/g, " ")}`);
    }
    report.cases.push(item);
    await writeFile(sampling ? ".agents/evals/companion-sampling-paired.json" : ".agents/evals/companion-style-paired.json", JSON.stringify(report, null, 2));
  }
} finally {
  await server.close();
}
