import { useEffect, useState } from "react";
import { DIALOGUE_REVIEWS_CHANGED, loadDialogueReviews, updateDialogueReview, deleteDialogueReview, exportDialogueReviews, isDialogueCollectionEnabled, setDialogueCollectionEnabled, summarizeDialogueReviews, type DialogueReview } from "../evaluation/dialogueReviews";

export function DialogueReviewsPanel() {
  const [entries, setEntries] = useState(loadDialogueReviews);
  const [draft, setDraft] = useState<DialogueReview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => setEntries(loadDialogueReviews());
    window.addEventListener(DIALOGUE_REVIEWS_CHANGED, refresh);
    return () => window.removeEventListener(DIALOGUE_REVIEWS_CHANGED, refresh);
  }, []);
  const scores = draft?.scores ?? { unwantedAdvice: false, repeatedTopic: false, note: "" };
  const summary = summarizeDialogueReviews(entries);
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportDialogueReviews()], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "ari-dialogue-reviews.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <details className="settings-category">
    <summary>Архив оценённых разговоров · {entries.length} примеров</summary>
    <p className="settings-note">Для проверки качества используем синтетические диалоги. Сбор разговоров из чата выключен по умолчанию; ранее сохранённые примеры доступны в архиве.</p>
    <label><input type="checkbox" checked={isDialogueCollectionEnabled()} onChange={event => { try { setDialogueCollectionEnabled(event.target.checked); setError(""); } catch { setError("Не удалось изменить сбор примеров"); } }} />Собирать примеры при оценке ответов</label>
    <p className="settings-note">Оценки ответов сохраняют локальные примеры. Секреты и очевидные контакты скрываются автоматически; перед экспортом проверь текст вручную. Ничего не отправляется в сеть.</p>
    <p className="settings-note">Готово к экспорту: {summary.privacyReviewed}. Непрошеные советы: {summary.unwantedAdvice}; повторы темы: {summary.repeatedTopic}.
      Естественность: {summary.naturalness.mean?.toFixed(1) ?? "—"}/5 ({summary.naturalness.count}); память: {summary.memoryAccuracy.mean?.toFixed(1) ?? "—"}/5 ({summary.memoryAccuracy.count}); вопросы: {summary.questionFit.mean?.toFixed(1) ?? "—"}/5 ({summary.questionFit.count}).</p>
    <button type="button" disabled={!entries.some(entry => entry.privacyReviewed)} onClick={download}>Экспорт проверенных примеров</button>
    {entries.length === 0 && <p>В архиве нет примеров. Оценки в чате сохраняют сцену только при явно включённом сборе.</p>}
    {entries.map(entry => <div key={entry.id} className="memory-fact-item">
      <span>{entry.feedback} · {entry.messages[entry.messages.length - 1]?.content.slice(0, 90)}</span>
      <button type="button" onClick={() => setDraft(structuredClone(entry))}>Проверить</button>
      <button type="button" onClick={() => { try { deleteDialogueReview(entry.id); if (draft?.id === entry.id) setDraft(null); setError(""); } catch { setError("Не удалось удалить пример"); } }}>Удалить</button>
    </div>)}
    {draft && <div>
      {draft.messages.map((message, index) => <label key={index}>{message.role === "user" ? "Пользователь" : "Ари"}
        <textarea value={message.content} onChange={event => setDraft({ ...draft, messages: draft.messages.map((turn, i) => i === index ? { ...turn, content: event.target.value } : turn), privacyReviewed: false })} />
      </label>)}
      {([['naturalness', 'Естественность'], ['memoryAccuracy', 'Точность памяти'], ['questionFit', 'Уместность вопросов']] as const).map(([key, label]) => <label key={key}>{label}
        <select value={scores[key] ?? ""} onChange={event => setDraft({ ...draft, scores: { ...scores, [key]: event.target.value ? Number(event.target.value) : undefined } })}>
          <option value="">Не оценено</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>)}
      <label><input type="checkbox" checked={scores.unwantedAdvice} onChange={event => setDraft({ ...draft, scores: { ...scores, unwantedAdvice: event.target.checked } })} />Непрошеный совет</label>
      <label><input type="checkbox" checked={scores.repeatedTopic} onChange={event => setDraft({ ...draft, scores: { ...scores, repeatedTopic: event.target.checked } })} />Повтор темы</label>
      <label>Комментарий<textarea value={scores.note} onChange={event => setDraft({ ...draft, scores: { ...scores, note: event.target.value } })} /></label>
      <label><input type="checkbox" checked={draft.privacyReviewed} onChange={event => setDraft({ ...draft, privacyReviewed: event.target.checked })} />Проверил текст: личных данных не осталось</label>
      <button type="button" onClick={() => { try { updateDialogueReview(draft); setDraft(null); setError(""); } catch { setError("Не удалось сохранить проверку"); } }}>Сохранить</button>
      <button type="button" onClick={() => setDraft(null)}>Закрыть</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
