import { AgentWorkspace } from './AgentWorkspace';
export function AgentMemoryPanel({ onBack }: { onBack: () => void }) {
  return <section><button onClick={onBack}>Назад</button><AgentWorkspace /></section>;
}
