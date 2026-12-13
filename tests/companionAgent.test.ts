import { describe, expect, it, vi } from 'vitest';
import { runCompanionAgent, type AgentModel } from '../src/agent/companionAgent';
import type { ServiceClient } from '../src/agent/serviceClient';
const definition = (name: string) => ({ name, description: name, inputSchema: {} });
function services() {
  return { catalog: vi.fn(async () => ['productivity.overview', 'productivity.save', 'productivity.ack', 'memory.browse', 'memory.remember', 'memory.touch'].map(definition)),
    execute: vi.fn(async () => ({})), snapshot: vi.fn(), restore: vi.fn(), importLegacy: vi.fn() } as ServiceClient;
}
const final = { kind: 'final', text: 'Базилик уже в плане. Осталось убедить его расти.', emotion: 'amused', usedMemoryIds: [] };
const input = () => ({ runId: 'r1', history: [{ role: 'user' as const, content: 'Посади базилик в план', messageId: 'u1' }], context: {}, services: services(), memoryEnabled: true, reviewFinal: false, signal: new AbortController().signal });
describe('one model owns conversation and tools', () => {
  it('executes a model-selected action once and preserves its character reply verbatim', async () => {
    const base = input();
    const action = { kind: 'tool', callId: 'task', tool: 'productivity.save', arguments: { title: 'Базилик', kind: 'task', status: 'open' } };
    const model = vi.fn().mockResolvedValueOnce(action).mockResolvedValueOnce(action).mockResolvedValueOnce(final);
    expect(await runCompanionAgent({ ...base, model })).toEqual(final);
    expect(vi.mocked(base.services.execute).mock.calls.filter(([call]) => call.tool === 'productivity.save')).toHaveLength(1);
    const prompt = model.mock.calls[0][0][0].content;
    expect(prompt).toContain('единственная Ари'); expect(prompt).not.toContain('"name":"productivity.ack"');
  });
  it('rejects fabricated memory sources and lets the model correct its tool call', async () => {
    const base = input();
    const model = vi.fn().mockResolvedValueOnce({ kind: 'tool', callId: 'bad', tool: 'memory.remember', arguments: { evidence: [{ messageId: 'u1', quote: 'Люблю грибы' }] } }).mockResolvedValueOnce(final);
    await runCompanionAgent({ ...base, model });
    expect(vi.mocked(base.services.execute).mock.calls.some(([call]) => call.tool === 'memory.remember')).toBe(false);
    expect(model.mock.calls[1][0].some((item: { content: string }) => item.content.includes('exact quote'))).toBe(true);
  });
  it('stores exact user evidence without a language-specific classifier', async () => {
    const base = input();
    const args = { kind: 'topic', text: 'Базилик', importance: 0.7, reason: 'Общая тема', evidence: [{ messageId: 'u1', quote: 'базилик' }] };
    const model = vi.fn().mockResolvedValueOnce({ kind: 'tool', callId: 'remember', tool: 'memory.remember', arguments: args }).mockResolvedValueOnce(final);
    await runCompanionAgent({ ...base, model });
    expect(base.services.execute).toHaveBeenCalledWith({ requestId: 'r1:call:remember', tool: 'memory.remember', arguments: args }, base.signal);
  });
  it('does not execute tools or return a stale reply after cancellation', async () => {
    const base = input(); const abort = new AbortController();
    const model: AgentModel = async () => { abort.abort(); return { kind: 'tool', callId: 'task', tool: 'productivity.save', arguments: {} }; };
    await expect(runCompanionAgent({ ...base, signal: abort.signal, model })).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.mocked(base.services.execute).mock.calls.some(([call]) => call.tool === 'productivity.save')).toBe(false);
  });
  it('honors disabled memory for reads and model-selected writes', async () => {
    const base = input();
    const model = vi.fn().mockResolvedValueOnce({ kind: 'tool', callId: 'bad', tool: 'memory.remember', arguments: {} }).mockResolvedValueOnce(final);
    await runCompanionAgent({ ...base, memoryEnabled: false, model });
    expect(vi.mocked(base.services.execute).mock.calls.some(([call]) => call.tool.startsWith('memory.'))).toBe(false);
  });
  it('permits deliberate silence only for initiative and propagates transport failures', async () => {
    const base = input();
    expect(await runCompanionAgent({ ...base, proactive: true, model: async () => ({ kind: 'silent' }) })).toEqual({ kind: 'silent' });
    const failing = vi.fn(async () => { throw new Error('Model unavailable'); });
    await expect(runCompanionAgent({ ...base, model: failing })).rejects.toThrow('Model unavailable'); expect(failing).toHaveBeenCalledTimes(1);
  });
  it('asks the same model to edit its hidden draft using the complete tool trace', async () => {
    const base = input();
    const model = vi.fn().mockResolvedValueOnce({ ...final, text: 'Вчера я поливала твой сад.' }).mockResolvedValueOnce(final);
    expect(await runCompanionAgent({ ...base, reviewFinal: true, model })).toEqual(final);
    expect(model).toHaveBeenCalledTimes(2);
    expect(model.mock.calls[1][0].some((message: { content: string }) => message.content.includes('reviewBeforeDelivery'))).toBe(true);
  });
  it('lets the character explain a service outage without inventing success or using a canned fallback', async () => {
    const base = input(); vi.mocked(base.services.catalog).mockRejectedValueOnce(new Error('Gateway unavailable'));
    const reply = { ...final, text: 'Сейчас до планера не достучалась. Саму идею я поняла; запись пока не создана.' };
    const model = vi.fn(async () => reply);
    expect(await runCompanionAgent({ ...base, model })).toEqual(reply);
    expect(model.mock.calls[0][0].some((message: { content: string }) => message.content.includes('Gateway unavailable'))).toBe(true);
  });
  it('feeds an invalid draft back to the model so schema repair can address the actual mistake', async () => {
    const base = input(); const invalid = { reply: 'Неправильная структура' };
    const model = vi.fn().mockResolvedValueOnce(invalid).mockResolvedValueOnce(final);
    expect(await runCompanionAgent({ ...base, model })).toEqual(final);
    expect(model).toHaveBeenCalledTimes(2);
    expect(model.mock.calls[1][0].some((message: { role: string; content: string }) => message.role === 'assistant' && message.content === JSON.stringify(invalid))).toBe(true);
  });
});
