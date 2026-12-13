import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ChatPanelProps } from './ChatPanel';
import { loadChatHistory, saveChatHistory } from '../chat/chatHistory';
import type { ChatMessage } from '../types/chat';
import { createServiceClient, loadAgentConnection, saveAgentConnection } from '../agent/serviceClient';
import { runCompanionAgent } from '../agent/companionAgent';
import { desktopTools } from '../agent/desktopTools';
import { completeLlmJson } from '../llm/llmClient';
import { importLegacyIntoServices } from '../agent/legacyImport';
import { isQuietHours } from '../character/reminders';
import { blipVoiceManager } from '../character/blipVoiceManager';
import { AgentWorkspace } from './AgentWorkspace';
import { useIdeAdvisorBridge } from './useIdeAdvisorBridge';
import { executeSafeAction, type SafeActionProposal } from '../tools/safeActions';
const SettingsPanel = lazy(() => import('./SettingsPanel').then(module => ({ default: module.SettingsPanel })));

export function AgentChatPanel(props: ChatPanelProps) {
  const [history, setHistory] = useState<ChatMessage[]>(() => loadChatHistory().map(message => ({ ...message, messageId: message.messageId ?? crypto.randomUUID() })));
  const ide = useIdeAdvisorBridge(props.settings.onboardingCompleted && props.settings.ideAdvisorEnabled);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connection, setConnection] = useState(loadAgentConnection);
  const [setup, setSetup] = useState(!connection.token);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspace, setWorkspace] = useState(false);
  const [pendingAction, setPendingAction] = useState<{ action: SafeActionProposal; finish: (approved: boolean) => void } | null>(null);
  const latest = useRef({ props, history }); latest.current = { props, history };
  const controller = useRef<AbortController | null>(null);
  const active = useRef(false);
  const lastInitiative = useRef(Date.now());
  const mounted = useRef(true);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { saveChatHistory(history); scroll.current?.scrollIntoView({ block: 'end' }); }, [history]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => {
    const cancel = () => controller.current?.abort();
    const restore = () => {
      cancel();
      const next = loadChatHistory().map(message => ({ ...message, messageId: message.messageId ?? crypto.randomUUID() }));
      latest.current.history = next; setHistory(next);
    };
    window.addEventListener('ari-agent-reset-start', cancel);
    window.addEventListener('ari-agent-history-restored', restore);
    return () => { window.removeEventListener('ari-agent-reset-start', cancel); window.removeEventListener('ari-agent-history-restored', restore); };
  }, []);

  async function run(proactive: boolean, events: Array<{ id: string }> = [], base = latest.current.history) {
    if (active.current) return;
    active.current = true; setBusy(true); setError('');
    const abort = new AbortController(); controller.current = abort;
    const { props: current } = latest.current;
    const client = createServiceClient();
    const runId = crypto.randomUUID();
    current.onStateChange('thinking');
    try {
      let importError: string | undefined;
      try { await importLegacyIntoServices(client); } catch (failure) { if (abort.signal.aborted) throw failure; importError = String(failure); }
      const modelSettings = { ...current.settings, contextTokens: Math.max(16384, current.settings.contextTokens) };
      const result = await runCompanionAgent({ runId, history: base, proactive, signal: abort.signal, services: client,
        memoryEnabled: current.settings.userMemoryEnabled, desktopTools: desktopTools(current.settings, (action, signal) => new Promise((resolve, reject) => {
          if (!latest.current.props.isOpen) current.onProactiveMessage();
          let settled = false;
          const cancel = () => { setPendingAction(null); reject(signal.reason ?? new DOMException('Остановлено', 'AbortError')); };
          signal.addEventListener('abort', cancel, { once: true });
          setPendingAction({ action, finish: approved => {
            if (settled) return; settled = true;
            signal.removeEventListener('abort', cancel); setPendingAction(null);
            if (!approved) { reject(new Error('Пользователь отклонил действие')); return; }
            void executeSafeAction(action, current.settings).then(resolve, reject);
          } });
        })),
        context: { events, importError, activeWindow: current.settings.activityTrackingEnabled ? current.activeWindow : null, ideSnapshot: ide.snapshot, mood: current.mood, attention: current.attention, userIdleSeconds: current.userIdleSeconds,
          quiet: isQuietHours(current.settings), feedback: base.filter(message => message.reaction).slice(-10).map(message => ({ messageId: message.messageId, reaction: message.reaction })) },
        model: (messages, signal) => completeLlmJson(messages, modelSettings, Math.max(1600, current.settings.maxTokens), 'chat', signal) });
      if (abort.signal.aborted || !mounted.current) return;
      if (result.kind === 'final') {
        const next: ChatMessage[] = [...base, { role: 'assistant', content: result.text, emotion: result.emotion, messageId: crypto.randomUUID(), proactive }];
        latest.current.history = next; setHistory(next); saveChatHistory(next);
        current.onEmotionChange(result.emotion, proactive ? 'initiative' : 'model');
        if (proactive && !current.isOpen) { current.onAmbientBubble?.(result.text); current.onProactiveEmitted?.(result.emotion); }
        // Delivery precedes acknowledgement and mention bookkeeping.
        const ids = result.handledEventIds?.filter(id => events.some(event => event.id === id)) ?? [];
        if (ids.length) await client.execute({ requestId: `${runId}:ack`, tool: 'productivity.ack', arguments: { ids } }, abort.signal);
        if (current.settings.userMemoryEnabled && result.usedMemoryIds.length) await client.execute({ requestId: `${runId}:touch`, tool: 'memory.touch', arguments: { ids: result.usedMemoryIds } }, abort.signal);
        window.dispatchEvent(new Event('ari-agent-data-changed'));
        if (!isQuietHours(current.settings)) void blipVoiceManager.speak(result.text, { settings: current.settings, emotion: result.emotion, reply: true, activeWindow: current.activeWindow });
      }
    } catch (failure) {
      if (!abort.signal.aborted && mounted.current) setError(failure instanceof Error ? failure.message : 'Не удалось завершить ход');
    } finally {
      active.current = false; controller.current = null;
      if (mounted.current) { setBusy(false); current.onStateChange(current.isOpen ? 'listening' : 'idle'); }
    }
  }
  const runRef = useRef(run); runRef.current = run;
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const { props: current } = latest.current;
      if (active.current || !loadAgentConnection().token || isQuietHours(current.settings)) return;
      try {
        const result = await createServiceClient().execute({ requestId: crypto.randomUUID(), tool: 'productivity.events', arguments: {} }) as { events: Array<{ id: string }> };
        const due = result.events.length > 0;
        const interval = current.settings.proactiveIntervalMinutes * 60000;
        if (!due && (!current.settings.proactiveEnabled || Date.now() - lastInitiative.current < interval)) return;
        lastInitiative.current = Date.now();
        await runRef.current(true, result.events);
      } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'Сервисы недоступны'); }
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  if (!props.isOpen) return null;
  return <section className="chat-panel open agent-chat-panel" aria-label="Разговор с Ари">
    <header className="chat-header"><strong>Ари</strong><div>
      <button onClick={() => setWorkspace(!workspace)}>Планы и память</button>
      <button onClick={() => setSettingsOpen(!settingsOpen)}>Настройки</button>
      <button onClick={() => setSetup(!setup)}>Подключение</button>
      <button onClick={props.onCollapseChat} aria-label="Свернуть чат">×</button>
    </div></header>
    {setup && <form className="agent-setup" onSubmit={event => { event.preventDefault(); try { saveAgentConnection(connection); setSetup(false); setError(''); } catch (failure) { setError(String(failure)); } }}>
      <label>Адрес сервисов<input value={connection.url} onChange={event => setConnection({ ...connection, url: event.target.value })} /></label>
      <label>Ключ подключения<input type="password" autoComplete="off" value={connection.token} onChange={event => setConnection({ ...connection, token: event.target.value })} /></label>
      <button>Подключить</button>
    </form>}
    {settingsOpen && <Suspense fallback={<p>Загрузка настроек…</p>}><SettingsPanel settings={props.settings} onChange={props.onSettingsChange} onClose={() => setSettingsOpen(false)} ollamaOnline={props.ollamaOnline} activeWindow={props.activeWindow} ideAdvisorStatus={ide.status} ideAdvisorSnapshot={ide.snapshot} ideAdvisorError={ide.error} /></Suspense>}
    {workspace && <AgentWorkspace />}
    {pendingAction && <div role="dialog" aria-label="Подтверждение действия"><p>{pendingAction.action.title}</p><pre>{pendingAction.action.target ?? pendingAction.action.content}</pre>
      <button onClick={() => pendingAction.finish(true)}>Выполнить</button><button onClick={() => pendingAction.finish(false)}>Отмена</button></div>}
    <div className="chat-messages" aria-live="polite">
      {history.filter(message => message.role !== 'system').map(message => <article key={message.messageId} className={`chat-message ${message.role}`}>
        <span className="agent-message-text">{message.content}</span>
        {message.role === 'assistant' && <div aria-label="Оценить ответ">{['👍', '👎', '😂'].map(reaction => <button key={reaction} aria-pressed={message.reaction === reaction}
          onClick={() => setHistory(all => all.map(item => item.messageId === message.messageId ? { ...item, reaction: item.reaction === reaction ? undefined : reaction } : item))}>{reaction}</button>)}</div>}
      </article>)}
      <div ref={scroll} />
    </div>
    {error && <p role="alert">{error}</p>}
    <form className="chat-input-row" onSubmit={event => { event.preventDefault(); if (!text.trim() || active.current) return;
      const next: ChatMessage[] = [...history, { role: 'user', content: text.trim(), messageId: crypto.randomUUID() }];
      setText(''); latest.current.history = next; setHistory(next); lastInitiative.current = Date.now(); void run(false, [], next); }}>
      <textarea aria-label="Сообщение Ари" value={text} onChange={event => setText(event.target.value)} disabled={busy} />
      {busy ? <button type="button" onClick={() => controller.current?.abort()}>Остановить</button> : <button disabled={!text.trim()}>Отправить</button>}
    </form>
  </section>;
}
