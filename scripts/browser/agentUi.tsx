import React from 'react';
import { createRoot } from 'react-dom/client';
import { AgentChatPanel } from '../../src/app/AgentChatPanel';
import { defaultSettings } from '../../src/settings/appSettings';
import { saveAgentConnection } from '../../src/agent/serviceClient';
import { loadChatHistory } from '../../src/chat/chatHistory';
import { createServiceClient } from '../../src/agent/serviceClient';
import { exportAriData, importAriData, resetAllLocalData } from '../../src/platform/dataBackup';
import JSZip from 'jszip';
import '../../src/app/styles.css';
import '../../src/agent/agent.css';
declare global { interface Window { agentUiResult?: Promise<unknown>; testConnection: { url: string; token: string }; } }
saveAgentConnection(window.testConnection);
const host = document.createElement('div'); host.style.height = '900px'; document.body.append(host);
const root = createRoot(host);
const noop = () => {};
window.agentUiResult = (async () => {
  const checks: Array<{ name: string; pass: boolean }> = [];
  const check = (name: string, pass: boolean) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
  root.render(<AgentChatPanel isOpen settings={{ ...defaultSettings, onboardingCompleted: false, ideAdvisorEnabled: false, userMemoryEnabled: true, voiceEnabled: false }}
    onSettingsChange={noop} onEmotionChange={noop} onStateChange={noop} onProactiveMessage={noop} ollamaOnline activeWindow={null}
    mood={{ warmth: 0.3, energy: 0.5, irritation: 0, updatedAt: 1 }} emotion="neutral" attention="listening" scene="focus" lifecycle="awake" userIdleSeconds={0}
    pomodoro={{ phase: 'idle' } as never} characterState="idle" />);
  const wait = async (condition: () => boolean) => { for (let i = 0; i < 200 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 100)); if (!condition()) throw new Error('UI wait timed out'); };
  const button = (text: string) => [...host.querySelectorAll('button')].find(button => button.textContent === text)!;
  await wait(() => Boolean(host.querySelector('textarea')));
  check('chat_visible_and_interactive', getComputedStyle(host.querySelector('section')!).pointerEvents === 'auto' && getComputedStyle(host.querySelector('section')!).opacity === '1');
  const textarea = host.querySelector('textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Запиши задачу полить базилик');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(() => !button('Отправить').disabled); button('Отправить').click();
  await wait(() => Boolean(host.textContent?.includes('Базилик в плане')));
  check('model_reply_shown_after_tool', loadChatHistory().some(message => message.role === 'assistant' && message.content.includes('Базилик в плане')));
  button('Планы и память').click(); await wait(() => Boolean(host.textContent?.includes('Полить базилик')));
  check('workspace_reads_same_service_tasks', Boolean(host.textContent?.includes('Полить базилик')));
  let projectedTimer: { minutes?: number; status?: string } | undefined;
  const onTimer = (event: Event) => { projectedTimer = (event as CustomEvent).detail; };
  window.addEventListener('ari-agent-timer', onTimer);
  button('Фокус').click(); await wait(() => Boolean(host.querySelector('.agent-timer')));
  check('service_focus_updates_workspace_and_avatar_channel', projectedTimer?.minutes === 25 && projectedTimer?.status === 'running');
  window.removeEventListener('ari-agent-timer', onTimer);
  button('Готово').click(); await wait(() => !host.querySelector('.agent-entities')?.textContent?.includes('Полить базилик'));
  check('workspace_updates_service_task', true);
  button('👍').click(); await new Promise(resolve => setTimeout(resolve, 120));
  check('rating_persists_without_scene_collection', loadChatHistory().some(message => message.reaction === '👍') && localStorage.getItem('desktop-character.dialogue-reviews.v1') === null);
  root.unmount();
  let captured: Blob | undefined;
  const originalUrl = URL.createObjectURL, originalClick = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = blob => { captured = blob as Blob; return 'blob:test'; };
  HTMLAnchorElement.prototype.click = () => {};
  try {
    await exportAriData();
    const zip = await JSZip.loadAsync(await captured!.arrayBuffer());
    const saved = JSON.parse(await zip.file('agent-services.json')!.async('string'));
    check('zip_contains_canonical_services_without_connection_secret', saved.productivity.entities.some((item: { title: string }) => item.title === 'Полить базилик') && !JSON.stringify(saved).includes(window.testConnection.token));
    await resetAllLocalData();
    check('reset_clears_service_data', ((await createServiceClient().snapshot()).productivity as { entities: unknown[] }).entities.length === 0);
    await importAriData(new File([captured!], 'agent-test.zip'));
    check('zip_restore_recovers_canonical_service_data', ((await createServiceClient().snapshot()).productivity as { entities: Array<{ title: string }> }).entities.some(item => item.title === 'Полить базилик'));
  } finally { URL.createObjectURL = originalUrl; HTMLAnchorElement.prototype.click = originalClick; }
  return { source: 'synthetic', checks };
})().catch(error => ({ error: String(error) }));
