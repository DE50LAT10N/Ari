import type { ChatMessage } from '../types/chat';
import { isCharacterEmotion, type CharacterEmotion } from '../types/character';
import { agentPrompt } from './agentPrompt';
import type { ServiceClient, ToolDefinition } from './serviceClient';

type Final = { kind: 'final'; text: string; emotion: CharacterEmotion; usedMemoryIds: string[]; handledEventIds?: string[] };
type Silent = { kind: 'silent' };
type Action = { kind: 'tool'; callId: string; tool: string; arguments: Record<string, unknown> };
export type AgentModel = (messages: ChatMessage[], signal: AbortSignal) => Promise<unknown>;
export type DesktopTool = ToolDefinition & { execute(args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> };
export type AgentResult = Final | Silent;

function parseStep(value: unknown): Final | Silent | Action {
  if (!value || typeof value !== 'object') throw new Error('Expected an object');
  const item = value as Record<string, unknown>;
  if (item.kind === 'silent') return { kind: 'silent' };
  if (item.kind === 'final' && typeof item.text === 'string' && item.text.trim() && typeof item.emotion === 'string' && isCharacterEmotion(item.emotion) &&
    (item.usedMemoryIds === undefined || (Array.isArray(item.usedMemoryIds) && item.usedMemoryIds.every(id => typeof id === 'string'))) &&
    (item.handledEventIds === undefined || (Array.isArray(item.handledEventIds) && item.handledEventIds.every(id => typeof id === 'string')))) return { ...item, usedMemoryIds: item.usedMemoryIds ?? [] } as Final;
  if (item.kind === 'tool' && typeof item.callId === 'string' && item.callId && typeof item.tool === 'string' && item.arguments && typeof item.arguments === 'object' && !Array.isArray(item.arguments)) return item as Action;
  throw new Error('Invalid step schema. tool requires kind=tool, callId:string, tool:string, arguments:object. final requires kind=final, text:nonempty string, emotion:one of catalog emotions. usedMemoryIds and handledEventIds are optional string arrays. silent requires kind=silent.');
}

export async function runCompanionAgent(input: {
  runId: string; history: ChatMessage[]; context: unknown; proactive?: boolean;
  model: AgentModel; services: ServiceClient; signal: AbortSignal;
  memoryEnabled: boolean; desktopTools?: DesktopTool[]; maxSteps?: number;
  reviewFinal?: boolean;
  onTool?: (name: string) => void;
  onStep?: (event: { type: string; value: unknown }) => void;
}): Promise<AgentResult> {
  const check = () => { if (input.signal.aborted) throw input.signal.reason ?? new DOMException('Остановлено', 'AbortError'); };
  check();
  let unavailable: string | undefined;
  let definitions: ToolDefinition[] = [];
  try { definitions = await input.services.catalog(input.signal); }
  catch (error) { check(); unavailable = String(error); }
  const remoteTools = definitions.filter(tool =>
    !['memory.touch', 'productivity.ack'].includes(tool.name) && (input.memoryEnabled || !tool.name.startsWith('memory.')));
  const desktopTools = input.desktopTools ?? [];
  const catalog = [...remoteTools, ...desktopTools.map(({ execute: _execute, ...tool }) => tool)];
  const execute = async (name: string, args: Record<string, unknown>, callId: string) => {
    check();
    const local = desktopTools.find(tool => tool.name === name);
    if (!catalog.some(tool => tool.name === name)) throw new Error('Unknown or disabled tool');
    if (name === 'memory.remember') {
      const evidence = args.evidence;
      if (!Array.isArray(evidence) || !evidence.length || !evidence.every(item =>
        typeof item?.quote === 'string' && item.quote.trim() && input.history.some(message => message.role === 'user' && message.messageId === item.messageId && message.content.includes(item.quote))))
        throw new Error('Memory evidence must be an exact quote from an available user message');
    }
    input.onTool?.(name);
    return local ? local.execute(args, input.signal) : input.services.execute({ requestId: `${input.runId}:${callId}`, tool: name, arguments: args }, input.signal);
  };
  const bootstrap = async (name: string, id: string) => {
    if (!catalog.some(tool => tool.name === name)) return { unavailable: `${name} is not available in the service catalog` };
    try { return await execute(name, {}, id); } catch (error) { check(); return { unavailable: String(error) }; }
  };
  const [productivity, memory] = await Promise.all([
    bootstrap('productivity.overview', 'overview'),
    input.memoryEnabled ? bootstrap('memory.browse', 'memory') : Promise.resolve(null),
  ]);
  const messages: ChatMessage[] = [
    { role: 'system', content: agentPrompt(catalog) },
    { role: 'user', content: JSON.stringify({ runtimeEvent: true, proactive: Boolean(input.proactive), now: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      context: input.context, servicesUnavailable: unavailable, productivity, memory, sourceMessages: input.history.filter(item => item.role === 'user').slice(-60).map(({ messageId, content }) => ({ messageId, content })) }) },
    ...input.history.filter(message => message.role !== 'system').slice(-60),
  ];
  const completed = new Map<string, { signature: string; result: unknown }>();
  let reviewed = false;
  for (let step = 0; step < (input.maxSteps ?? 24); step++) {
    check();
    let next: Final | Silent | Action;
    const response = await input.model(messages, input.signal);
    input.onStep?.({ type: 'model', value: response });
    try { next = parseStep(response); }
    catch (error) {
      check();
      messages.push({ role: 'assistant', content: JSON.stringify(response) });
      messages.push({ role: 'user', content: JSON.stringify({ protocolError: String(error), instruction: 'Исправь JSON по схеме; выполненные действия не повторяй.' }) });
      continue;
    }
    check();
    if (next.kind === 'silent') {
      if (input.proactive) return next;
      messages.push({ role: 'user', content: '{"protocolError":"User turn requires final reply"}' }); continue;
    }
    if (next.kind === 'final') {
      if (input.reviewFinal !== false && !reviewed) {
        reviewed = true;
        messages.push({ role: 'assistant', content: JSON.stringify(next) });
        messages.push({ role: 'user', content: JSON.stringify({ reviewBeforeDelivery: true,
          instruction: 'Это твой черновик, пользователь его ещё не видел. Перед показом отредактируй как Ари: выполнила ли ты просьбу по существу; соответствует ли тон переживанию и пожеланиям собеседника; подтверждены ли воспоминания, события и результат действий доступными источниками и результатами инструментов. Собственная воображаемая сцена не является реальной биографией или общей историей. Убери неподтверждённое, шаблонное и лишнее, сохрани конкретный живой отклик. При нехватке данных честно уточни. Если черновик уже хорош, можешь сохранить его. Верни final по той же схеме, либо сначала вызови действительно необходимый инструмент. Не повторяй уже выполненные действия.' }) });
        continue;
      }
      return next;
    }
    messages.push({ role: 'assistant', content: JSON.stringify(next) });
    const signature = JSON.stringify([next.tool, next.arguments]);
    try {
      const prior = completed.get(next.callId);
      if (prior && prior.signature !== signature) throw new Error('callId already used for another operation');
      const result = prior ? prior.result : await execute(next.tool, next.arguments, `call:${next.callId}`);
      check(); completed.set(next.callId, { signature, result });
      messages.push({ role: 'user', content: JSON.stringify({ toolResult: { callId: next.callId, tool: next.tool, result } }) });
    } catch (error) {
      check();
      input.onStep?.({ type: 'toolError', value: { callId: next.callId, error: String(error) } });
      messages.push({ role: 'user', content: JSON.stringify({ toolError: { callId: next.callId, tool: next.tool, message: String(error) } }) });
    }
  }
  throw new Error('Ари не завершила ход в пределах бюджета инструментов. Выполненные действия сохранены.');
}
