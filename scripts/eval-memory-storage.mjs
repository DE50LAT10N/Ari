// Isolated Chromium profile: real IndexedDB/localStorage, actual app modules.
// No user profile or Ari app data is opened.
import { createServer } from "vite";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, mkdtemp } from "node:fs/promises";
import path from "node:path";

const out = path.resolve(".agents/evals");
const live = process.argv.includes("--live");
const ui = process.argv.includes("--ui");
await mkdir(out, { recursive: true });
const profile = await mkdtemp(path.join(out, "storage-browser-"));
function storagePage(_req, res) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(`<script>window.storageBootstrap=true;window.addEventListener('error',event=>{window.storageError=event.message;});</script><script type="module">
    import { addUserMemoryFacts, loadUserMemory, selectUserMemoryContext, updateUserMemoryFact, clearUserMemory, importUserMemoryFacts } from '/src/memory/userMemory.ts';
    import { applyExtractedFacts } from '/src/memory/memoryPolicy.ts';
    import { saveChatHistory, loadChatHistory } from '/src/chat/chatHistory.ts';
    import { deriveConversationState, suppressConversationAdvice } from '/src/chat/conversationState.ts';
    import { addEpisodes, loadEpisodes, addOpenLoops } from '/src/memory/episodicMemory.ts';
    import { addToAriInbox, resolveAriInboxItem } from '/src/memory/ariInbox.ts';
    import { loadTasks } from '/src/tasks/taskStore.ts';
    import { pickMemorySnippet } from '/src/memory/memoryProactive.ts';
    import { recordMemoryCallbackSent } from '/src/memory/memoryCallbackHistory.ts';
    window.storageResult = (async () => {
      const checks = [];
      const check = (name, pass, detail) => checks.push({ name, pass, detail });
      await addUserMemoryFacts(['Пользователь любит корицу в кофе'], 'manual');
      await addUserMemoryFacts(['Пользователь любит музыку рок'], 'manual');
      await addUserMemoryFacts(['Пользователь любит корицу в булочках'], 'manual');
      const before = await loadUserMemory();
      for (let i = 0; i < 20; i++) await selectUserMemoryContext('корицу кофе', 1, 0);
      check('retrieval_is_read_only', JSON.stringify(await loadUserMemory()) === JSON.stringify(before));
      await addUserMemoryFacts(['Пользователь теперь не любит корицу в кофе'], 'manual');
      const all = await loadUserMemory();
      const active = all.filter(fact => !fact.supersededAt);
      check('correction_replaces_old_fact', active.some(fact => fact.text === 'Пользователь теперь не любит корицу в кофе') &&
        !active.some(fact => fact.text === 'Пользователь любит корицу в кофе'), all);
      check('correction_keeps_unrelated_preference', active.some(fact => fact.text === 'Пользователь любит музыку рок'));
      check('correction_keeps_other_context', active.some(fact => fact.text === 'Пользователь любит корицу в булочках'));
      await addUserMemoryFacts(['Пользователь обожает ваниль', 'Пользователь обожает ваниль'], 'manual');
      check('batch_deduplicates', (await loadUserMemory()).filter(fact => !fact.supersededAt && fact.text === 'Пользователь обожает ваниль').length === 1);
      await addUserMemoryFacts(['Пользователь любит музыку джаз'], 'manual');
      const candidates = (await loadUserMemory()).filter(fact => !fact.supersededAt);
      const first = pickMemorySnippet(candidates, [], [], 'музыку');
      if (first) recordMemoryCallbackSent(first.text);
      const second = pickMemorySnippet(candidates, [], [], 'музыку');
      check('callback_rotates_after_send', Boolean(first && second && first.text !== second.text), { first, second });
      ${live ? `
      const { defaultSettings } = await import('/src/settings/appSettings.ts');
      const { postprocessConversationMemory } = await import('/src/memory/conversationPostprocess.ts');
      const { buildMessages } = await import('/src/character/promptBuilder.ts');
      const { streamLocalLlm } = await import('/src/llm/localLlmClient.ts');
      const { runReplyRevisionPipeline } = await import('/src/app/replyRevisionPipeline.ts');
      const settings = { ...defaultSettings, temperature: 0.4, maxTokens: 220 };
      const user = 'Запомни: я предпочитаю зелёный чай с жасмином.';
      const extracted = await postprocessConversationMemory(user, 'А я предположила, что ты любишь кофе с карамелью.', [], settings);
      const applied = await applyExtractedFacts(extracted.facts, user);
      const recalled = await selectUserMemoryContext('чай жасмин', 3, 0);
      check('live_extraction_persists_user_preference', applied.autoCommitted > 0 && recalled.facts.some(fact => /чай|жасмин/iu.test(fact.text)), { extracted, applied, recalled });
      check('live_extraction_ignores_ari_assumption', !extracted.facts.some(fact => /карамель/iu.test(fact.text)));
      const history = [{ role: 'user', content: 'Какой чай я предпочитаю?' }];
      const context = { responseMode: 'direct_answer', userFacts: recalled.facts.map(fact => fact.text) };
      const generate = messages => streamLocalLlm(messages, settings, () => {}, () => {}, AbortSignal.timeout(180000));
      const raw = await generate(buildMessages(history, context));
      const options = { responseMode: 'direct_answer', userAskedQuestion: true,
        validationContext: { hasVision: false, hasRag: false, hasMemory: recalled.facts.length > 0, memoryEvidence: recalled.facts.map(fact => fact.text) } };
      const { processed } = await runReplyRevisionPipeline({
        reply: raw, fittedHistory: history, runtimeContext: context, processReplyOptions: options,
        settings, ollamaOnline: true, activeWindow: null, responseMode: 'direct_answer', proactive: false,
        runStream: generate, clearVisibleStreamDraft: async () => {}, logError: () => {}, ariLog: () => {},
      });
      check('live_reply_uses_persisted_preference', /зел[её]н/iu.test(processed.content) && /жасмин/iu.test(processed.content), processed);
      check('live_reply_passes_revision', processed.validation.valid && !/вы предпочитаете/iu.test(processed.content), processed);
      ` : ""}
      await applyExtractedFacts([{ text: 'Пользователь выращивает орхидеи', evidence: 'я выращиваю орхидеи', importance: 'useful', confidence: 0.9 }], 'Запомни: я выращиваю орхидеи', 'evidence-user-1');
      const sourced = (await loadUserMemory()).find(fact => fact.text === 'Пользователь выращивает орхидеи');
      check('source_quote_and_message_id_persist', sourced?.evidenceHistory?.[0]?.quote === 'я выращиваю орхидеи' && sourced?.evidenceHistory?.[0]?.messageId === 'evidence-user-1', sourced);
      await applyExtractedFacts([{ text: 'Пользователь выращивает орхидеи', evidence: 'я выращиваю орхидеи', importance: 'useful', confidence: 0.9 }], 'Запомни: я выращиваю орхидеи', 'evidence-user-1');
      check('same_source_replay_does_not_reconfirm', JSON.stringify((await loadUserMemory()).find(fact => fact.id === sourced.id)) === JSON.stringify(sourced));
      await updateUserMemoryFact(sourced.id, 'Пользователь выращивает две орхидеи');
      const edited = (await loadUserMemory()).find(fact => fact.id === sourced.id);
      check('manual_edit_keeps_original_source', edited.evidenceHistory.length === 2 && edited.evidenceHistory[0].kind === 'user_statement' && edited.evidenceHistory[1].kind === 'manual_confirmation');
      await clearUserMemory();
      await importUserMemoryFacts([edited, { text: 'Старая запись без источника' }]);
      const restored = await loadUserMemory();
      check('backup_restore_keeps_provenance_and_identity', JSON.stringify(restored.find(fact => fact.id === edited.id)) === JSON.stringify(edited));
      check('legacy_record_has_no_invented_source', restored.find(fact => fact.text === 'Старая запись без источника').evidenceHistory.length === 0);
      saveChatHistory([{ role: 'user', content: 'Помоги с кодом' }, { role: 'user', content: 'Забудем про работу. Просто поболтаем без советов', messageId: 'thread-1' }, { role: 'assistant', content: 'Рядом' }]);
      const replayed = loadChatHistory();
      check('conversation_state_survives_history_reload', deriveConversationState(replayed).noAdvice && deriveConversationState(replayed).releasedTask && replayed[1].messageId === 'thread-1');
      check('proactive_advice_respects_replayed_state', suppressConversationAdvice(replayed, { proactive: true, proactiveReplyTone: 'advice' }));
      const inboxItem = addToAriInbox({ kind: 'memory', title: 'Предпочтение', body: 'Пользователь любит камерные концерты', sourceMessage: 'Я люблю камерные концерты', confidence: 0.7, reason: 'Проверка источников',
        metadata: { evidenceQuote: 'Я люблю камерные концерты', evidenceMessageId: 'inbox-user-1' } });
      await resolveAriInboxItem(inboxItem.id, 'keep');
      const confirmed = (await loadUserMemory()).find(fact => fact.text === 'Пользователь любит камерные концерты');
      check('inbox_confirmation_keeps_user_quote', confirmed.evidenceHistory.some(entry => entry.kind === 'user_statement' && entry.messageId === 'inbox-user-1') && confirmed.evidenceHistory.some(entry => entry.kind === 'manual_confirmation'));
      await addEpisodes([{ title: 'Общая шутка', text: 'Пользователь и Ari придумали шутку про оркестр цветов', evidenceHistory: [{ kind: 'user_statement', quote: 'Назовём это оркестром цветов', observedAt: Date.now(), messageId: 'episode-user-1' }] }]);
      check('episode_source_persists', (await loadEpisodes()).some(episode => episode.evidenceHistory?.some(entry => entry.messageId === 'episode-user-1')));
      await addOpenLoops([{ text: 'Потом обсудить камерный концерт', sourceQuote: 'Потом обсудим концерт', sourceMessageId: 'loop-user-1' }]);
      check('open_loop_source_persists', loadTasks().some(task => task.metadata?.evidenceMessageId === 'loop-user-1' && task.sourceMessage === 'Потом обсудим концерт'));
      ${ui ? `
      const { React, createRoot } = await import('/scripts/browser/companionUiRuntime.ts');
      const { DialogueReviewsPanel } = await import('/src/app/DialogueReviewsPanel.tsx');
      const { useMessageReactions } = await import('/src/app/useMessageReactions.ts');
      const { defaultSettings: uiSettings } = await import('/src/settings/appSettings.ts');
      const { loadAriSelfMemory } = await import('/src/character/selfMemory.ts');
      const { loadDialogueReviews, setDialogueCollectionEnabled } = await import('/src/evaluation/dialogueReviews.ts');
      function Harness() {
        const [history, setHistory] = React.useState([{ role: 'user', content: 'Аня: мой адрес test@example.com' }, { role: 'assistant', content: 'Давай просто поболтаем', messageId: 'ui-answer' }]);
        const [, setSelfMemory] = React.useState(loadAriSelfMemory);
        const reactions = useMessageReactions({ history, setHistory, setSelfMemory, settings: { ...uiSettings, userName: 'Аня' }, activeWindow: null, isOpen: false,
          onEmotionChange: () => {}, onStateChange: () => {} });
        return React.createElement(React.Fragment, null,
          React.createElement('button', { onClick: () => reactions.setMessageReaction(1, '👍') }, 'Оценить тестовый ответ'),
          React.createElement('button', { onClick: () => reactions.setMessageReaction(1, '😂') }, 'Другая оценка'),
          React.createElement(DialogueReviewsPanel));
      }
      const host = document.createElement('div'); document.body.appendChild(host);
      const root = createRoot(host); root.render(React.createElement(Harness));
      const settle = () => new Promise(resolve => setTimeout(resolve, 120));
      const button = text => [...host.querySelectorAll('button')].find(button => button.textContent === text);
      await settle();
      const originalRandom = Math.random; Math.random = () => 1;
      button('Оценить тестовый ответ').click(); await settle(); Math.random = originalRandom;
      check('ratings_do_not_collect_by_default', loadDialogueReviews().length === 0);
      setDialogueCollectionEnabled(true); await settle();
      button('Другая оценка').click(); await settle();
      check('reaction_hook_collects_real_review_flow', loadDialogueReviews().length === 1);
      check('review_ui_blocks_unreviewed_export', button('Экспорт проверенных примеров').disabled);
      host.querySelector('details').open = true; button('Проверить').click(); await settle();
      check('review_ui_previews_redacted_text', [...host.querySelectorAll('textarea')].some(element => element.value.includes('[EMAIL]')) && ![...host.querySelectorAll('textarea')].some(element => element.value.includes('test@example.com')));
      const privacy = [...host.querySelectorAll('label')].find(label => label.textContent.includes('Проверил текст'));
      privacy.querySelector('input').click(); await settle(); button('Сохранить').click(); await settle();
      check('review_ui_saves_privacy_approval', loadDialogueReviews()[0].privacyReviewed && !button('Экспорт проверенных примеров').disabled);
      let exportedBlob; let downloadClicked = false;
      const originalCreateURL = URL.createObjectURL.bind(URL), originalAnchorClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = blob => { exportedBlob = blob; return originalCreateURL(blob); };
      HTMLAnchorElement.prototype.click = function() { if (this.download === 'ari-dialogue-reviews.json') downloadClicked = true; else originalAnchorClick.call(this); };
      button('Экспорт проверенных примеров').click(); await settle();
      const exported = JSON.parse(await exportedBlob.text());
      check('review_ui_exports_approved_scene', downloadClicked && exported.scenes.length === 1 && exported.scenes[0].source === 'user_review');
      URL.createObjectURL = originalCreateURL; HTMLAnchorElement.prototype.click = originalAnchorClick;
      const collection = [...host.querySelectorAll('label')].find(label => label.textContent.includes('Собирать примеры'));
      collection.querySelector('input').click(); await settle(); button('Удалить').click(); await settle();
      Math.random = () => 1; button('Другая оценка').click(); await settle(); Math.random = originalRandom;
      check('review_ui_can_pause_and_delete_collection', loadDialogueReviews().length === 0);
      root.unmount(); host.remove();
      const { MemoryPanel } = await import('/src/app/MemoryPanel.tsx');
      const { recordSharedReferenceExchange, loadSharedReferences } = await import('/src/memory/sharedReferences.ts');
      recordSharedReferenceExchange([{ role: 'user', content: 'Плеер отключался на морозе' }, { role: 'user', content: 'Назовём его музыкальной картошкой', messageId: 'shared-ui-1' }], 'Хорошее имя');
      const memoryHost = document.createElement('div'); document.body.appendChild(memoryHost);
      const memoryRoot = createRoot(memoryHost); memoryRoot.render(React.createElement(MemoryPanel, { onBack: () => {} })); await settle();
      check('memory_ui_shows_shared_reference_and_source', memoryHost.textContent.includes('музыкальной картошкой') && memoryHost.textContent.includes('Назовём его'));
      const mute = [...memoryHost.querySelectorAll('button')].find(button => button.textContent === 'Не вспоминать самой');
      mute.click(); await settle();
      check('memory_ui_can_mute_shared_reference', loadSharedReferences()[0].muted === true);
      [...memoryHost.querySelectorAll('button')].find(button => button.textContent === 'Удалить название').click(); await settle();
      check('memory_ui_can_delete_shared_reference', loadSharedReferences().length === 0);
      memoryRoot.unmount(); memoryHost.remove();
      const reviewTools = await import('/src/evaluation/dialogueReviews.ts');
      const sharedTools = await import('/src/memory/sharedReferences.ts');
      const { exportAriData, importAriData, resetAllLocalData } = await import('/src/platform/dataBackup.ts');
      reviewTools.setDialogueCollectionEnabled(true);
      reviewTools.recordRatedConversation([{ role: 'user', content: 'Хочу поговорить про книгу' }, { role: 'assistant', content: 'Какой персонаж зацепил?', messageId: 'backup-review-1' }], 1, '👍');
      recordSharedReferenceExchange([{ role: 'user', content: 'Мой плеер замерзает' }, { role: 'user', content: 'Назовём его музыкальной картошкой' }], 'Хорошее имя');
      exportedBlob = undefined; downloadClicked = false;
      URL.createObjectURL = blob => { exportedBlob = blob; return originalCreateURL(blob); };
      HTMLAnchorElement.prototype.click = function() { if (this.download.startsWith('ari-backup-')) downloadClicked = true; else originalAnchorClick.call(this); };
      await exportAriData(false);
      const backupFile = new File([exportedBlob], 'test-companion.zip', { type: 'application/zip' });
      sharedTools.clearSharedReferences(); reviewTools.clearDialogueReviews();
      await importAriData(backupFile);
      check('companion_data_survives_real_zip_backup', downloadClicked && loadSharedReferences().length === 1 && loadDialogueReviews().some(entry => entry.sourceKey === 'backup-review-1') && JSON.parse(reviewTools.exportDialogueReviews()).scenes.length === 0);
      URL.createObjectURL = originalCreateURL; HTMLAnchorElement.prototype.click = originalAnchorClick;
      await resetAllLocalData();
      check('reset_clears_companion_personal_data', loadSharedReferences().length === 0 && loadDialogueReviews().length === 0);
      ` : ""}
      return { scope: 'real browser IndexedDB, localStorage and app memory modules; lexical recall without Tauri embeddings transport', checks };
    })().catch(error => ({ error: String(error), stack: error.stack }));
  </script>`);
}
const server = await createServer({
  configFile: false,
  cacheDir: path.join(profile, 'vite-cache'),
  optimizeDeps: { entries: [], noDiscovery: true, include: ui ? ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'jszip'] : [] },
  esbuild: { jsx: 'automatic' },
  server: { host: "127.0.0.1", port: 0, proxy: live ? { '/__ollama': {
    target: 'http://127.0.0.1:11434', rewrite: value => value.replace(/^\/__ollama/, ''),
  } } : {} },
  plugins: [{ name: "isolated-memory-evaluation", enforce: "pre",
    resolveId(id) { return live && id === '@tauri-apps/plugin-http' ? '\0eval-http' : null; },
    load(id) {
      if (id !== '\0eval-http') return null;
      return `export function fetch(url, options) {
        const parsed = new URL(url);
        if (parsed.origin !== 'http://127.0.0.1:11434' || /embed/.test(parsed.pathname)) throw new Error('Eval only permits local Ollama chat transport');
        return globalThis.fetch('/__ollama' + parsed.pathname, options);
      }`;
    },
    configureServer(server) {
    server.middlewares.use("/__memory_eval", storagePage);
  } }],
});
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/__memory_eval`;
const edge = spawn(process.env.EDGE_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", [
  "--headless=new", "--no-first-run", "--disable-extensions", "--remote-debugging-port=0", `--user-data-dir=${profile}`, url,
], { windowsHide: true, stdio: "ignore" });
let socket;
try {
  let port;
  for (let i = 0; i < 60; i++) {
    try { port = Number((await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  if (!port) throw new Error("Isolated browser did not expose a debugging port");
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find(page => page.url === url);
  if (!page) throw new Error("Evaluation page not found");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const browserErrors = [];
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Log.entryAdded" || message.method === "Runtime.exceptionThrown") {
      browserErrors.push(JSON.stringify(message.params).slice(0, 1200));
    }
  });
  socket.send(JSON.stringify({ id: -1, method: "Log.enable" }));
  socket.send(JSON.stringify({ id: -2, method: "Runtime.enable" }));
  let result;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Storage evaluation timed out")), live ? 240000 : 60000);
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id !== attempt) return;
      clearTimeout(timeout);
      if (message.error || message.result?.exceptionDetails) reject(new Error(JSON.stringify(message)));
      else resolve(message.result.result.value);
    };
    socket.send(JSON.stringify({ id: attempt, method: "Runtime.evaluate", params: {
      expression: "(async () => { for (let i=0; i<300 && !window.storageResult && !window.storageError; i++) await new Promise(r=>setTimeout(r,100)); return await window.storageResult ?? {error: window.storageError ?? 'Module did not start', href: location.href, bootstrap:window.storageBootstrap, ready:document.readyState, resources:performance.getEntriesByType('resource').map(item=>item.name)}; })()",
      awaitPromise: true, returnByValue: true,
    } }));
  });
      break;
    } catch (error) {
      if (attempt === 5 || !String(error).includes("Execution context was destroyed")) throw error;
      // Vite may reload once after discovering a dependency. Reattach to the
      // same browser page; do not launch another process or evaluation profile.
    }
  }
  if (result?.error) result.browserErrors = browserErrors.slice(-10);
  await writeFile(path.join(out, ui ? "companion-ui.json" : live ? "memory-storage-live.json" : "memory-storage.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result || result.error || result.checks.some(check => !check.pass)) process.exitCode = 1;
} finally {
  socket?.close();
  edge.kill();
  await server.close();
}
