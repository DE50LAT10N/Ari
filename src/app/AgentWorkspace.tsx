import { useEffect, useState } from 'react';
import { createServiceClient, loadAgentConnection } from '../agent/serviceClient';
import { importLegacyIntoServices } from '../agent/legacyImport';
type Entity = { id: string; kind: string; title: string; status: string; notes?: string; goalId?: string; nextAction?: string; implementationIntention?: string; obstacle?: string; copingPlan?: string; reminderAt?: number; dueAt?: number; [key: string]: unknown };
type Timer = { id: string; status: string; endsAt?: number; remainingMs?: number; intention: string; phase: string };
type Memory = { id: string; text: string; importance: number; reason: string; status: string; evidence: Array<{ quote: string }> };
export function AgentWorkspace({ compact = false }: { compact?: boolean }) {
  const [entities, setEntities] = useState<Entity[]>([]);
  const [timer, setTimer] = useState<Timer | null>(null);
  const [memory, setMemory] = useState<Memory[]>([]);
  const [edges, setEdges] = useState<Array<{ id: string; from: string; to: string; relation: string; reason: string }>>([]);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Partial<Entity>>({ kind: 'task', title: '', status: 'open' });
  const [minutes, setMinutes] = useState(25);
  const [clock, setClock] = useState(Date.now());
  const [saving, setSaving] = useState(false);
  const [entityFields, setEntityFields] = useState<string[]>([]);
  async function command(tool: string, args: Record<string, unknown>) {
    const result = await createServiceClient().execute({ requestId: crypto.randomUUID(), tool, arguments: args });
    return result;
  }
  async function refresh() {
    if (!loadAgentConnection().token) return;
    try {
      await importLegacyIntoServices(createServiceClient());
      const catalog = await createServiceClient().catalog();
      setEntityFields(Object.keys(catalog.find(tool => tool.name === 'productivity.save')?.inputSchema.properties ?? {}));
      const all: Entity[] = [];
      let offset: number | null = 0;
      do {
        const result = await command('productivity.overview', { offset, limit: 100 }) as { entities: Entity[]; timer: Timer; nextOffset: number | null };
        all.push(...result.entities); setTimer(result.timer); offset = result.nextOffset;
      } while (offset !== null);
      setEntities(all);
      if (!compact) { const result = await command('memory.browse', { limit: 100, includeInactive: true }) as { nodes: Memory[]; edges: typeof edges }; setMemory(result.nodes); setEdges(result.edges); }
      setError('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Не удалось загрузить данные'); }
  }
  useEffect(() => {
    let mounted = true;
    const update = () => { if (mounted) void refresh(); };
    update(); const poll = window.setInterval(update, 15000); const tick = window.setInterval(() => setClock(Date.now()), 1000);
    window.addEventListener('ari-agent-data-changed', update);
    return () => { mounted = false; clearInterval(poll); clearInterval(tick); window.removeEventListener('ari-agent-data-changed', update); };
  }, [compact]);
  async function mutate(tool: string, args: Record<string, unknown>) {
    if (saving) return;
    setSaving(true);
    try { const result = await command(tool, args); await refresh(); window.dispatchEvent(new Event('ari-agent-data-changed')); return result; }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Не удалось сохранить'); }
    finally { setSaving(false); }
  }
  const goals = entities.filter(item => item.kind === 'goal');
  const remaining = timer?.status === 'paused' ? timer.remainingMs ?? 0 : Math.max(0, (timer?.endsAt ?? clock) - clock);
  const editable = (entity: Entity) => Object.fromEntries(Object.entries(entity).filter(([key]) => entityFields.includes(key)));
  return <section className="agent-workspace" aria-label="Планы, фокус и память">
    {timer && <div className="agent-timer"><strong>{timer.intention}</strong> · {timer.phase === 'break' ? 'Отдых' : 'Фокус'} · {timer.status} · {Math.ceil(remaining / 60000)} мин
      {['running', 'paused'].includes(timer.status) && <>
        <button disabled={saving} onClick={() => void mutate('productivity.focus', { action: timer.status === 'paused' ? 'resume' : 'pause' })}>{timer.status === 'paused' ? 'Продолжить' : 'Пауза'}</button>
        <button disabled={saving} onClick={() => void mutate('productivity.focus', { action: 'stop' })}>Остановить</button>
      </>}
    </div>}
    <div className="agent-entities">{entities.filter(item => !['dismissed', 'done'].includes(item.status)).map(item => <article key={item.id}>
      <strong>{item.title}</strong><small> · {({ goal: 'Цель', task: 'Задача', plan: 'План', habit: 'Привычка', reflection: 'Разбор', experiment: 'Эксперимент' } as Record<string, string>)[item.kind]}</small>
      {item.nextAction && <p>{item.nextAction}</p>}
      {item.implementationIntention && <p>{item.implementationIntention}</p>}
      {item.reminderAt && <time>Напоминание: {new Date(item.reminderAt).toLocaleString()}</time>}
      <button disabled={saving} onClick={() => setDraft(editable(item))}>Изменить</button>
      <button disabled={saving} onClick={() => void mutate('productivity.save', { ...editable(item), status: 'done' })}>Готово</button>
      {item.kind === 'task' && <button disabled={saving} onClick={() => void mutate('productivity.focus', { action: 'start', taskId: item.id, ...(item.goalId ? { goalId: item.goalId } : {}), intention: item.nextAction ?? item.title, minutes, breakMinutes: 5 })}>Фокус</button>}
    </article>)}</div>
    {!compact && <>
      <label>Длительность фокуса, мин<input type="number" min={1} max={240} value={minutes} onChange={event => setMinutes(Number(event.target.value))} /></label>
      <form onSubmit={event => { event.preventDefault(); void mutate('productivity.save', draft as Record<string, unknown>).then(result => { if (result) setDraft(editable(result as Entity)); }); }}>
        <label>Что планируем<select value={draft.kind} disabled={Boolean(draft.id)} onChange={event => setDraft({ ...draft, kind: event.target.value })}>
          <option value="task">Задача</option><option value="goal">Цель</option><option value="plan">План</option><option value="habit">Привычка</option><option value="reflection">Разбор</option><option value="experiment">Эксперимент</option>
        </select></label>
        <label>Название<input required value={draft.title ?? ''} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>Цель<select value={draft.goalId ?? ''} onChange={event => { const next = { ...draft }; if (event.target.value) next.goalId = event.target.value; else delete next.goalId; setDraft(next); }}>
          <option value="">Без привязки</option>{goals.filter(item => item.id !== draft.id).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {(['nextAction', 'implementationIntention', 'obstacle', 'copingPlan', 'notes'] as const).map((key, i) => <label key={key}>{['Ближайший шаг', 'Когда, где и что сделаю', 'Что может помешать', 'Как справлюсь с препятствием', 'Заметки'][i]}
          <textarea value={draft[key] ?? ''} onChange={event => { const next = { ...draft }; if (event.target.value) next[key] = event.target.value; else delete next[key]; setDraft(next); }} /></label>)}
        <label>Напомнить<input type="datetime-local" value={draft.reminderAt ? new Date(draft.reminderAt - new Date(draft.reminderAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''} onChange={event => { const next = { ...draft }; if (event.target.value) next.reminderAt = new Date(event.target.value).getTime(); else delete next.reminderAt; setDraft(next); }} /></label>
        <button disabled={saving || !entityFields.length}>Сохранить</button><button type="button" onClick={() => setDraft({ kind: 'task', title: '', status: 'open' })}>Новая запись</button>
      </form>
      <details><summary>Память и связи · {memory.length}</summary>{memory.map(item => <article key={item.id}>
        <p>{item.text}</p><small>Значимость: {item.importance} · {item.status} · {item.reason}</small>
        <details><summary>Источники</summary>{item.evidence.map((source, index) => <blockquote key={index}>{source.quote}</blockquote>)}</details>
        {edges.filter(edge => edge.from === item.id || edge.to === item.id).map(edge => <p key={edge.id}>{edge.relation}: {memory.find(other => other.id === (edge.from === item.id ? edge.to : edge.from))?.text ?? 'Связанная тема'} — {edge.reason}</p>)}
        <button disabled={saving} onClick={() => void mutate('memory.forget', { id: item.id })}>Забыть</button>
      </article>)}</details>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function AgentTaskBoard({ chatOpen }: { chatOpen: boolean; onSpeakAbout?: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  if (chatOpen) return null;
  return <aside className="ari-task-board"><button onClick={() => setOpen(!open)}>Планы и фокус</button>{open && <AgentWorkspace compact />}</aside>;
}
