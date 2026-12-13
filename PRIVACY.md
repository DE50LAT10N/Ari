# Privacy — Ari Desktop Character

Новый агент использует локальные сервисы памяти и продуктивности. Их данные,
источники воспоминаний, квитанции действий и события напоминаний хранятся отдельно
в `.ari-services/` или Docker volumes. ZIP backup включает `agent-services.json`.
Ключ подключения не экспортируется. Он хранится в отдельной локальной настройке
desktop; не передавайте его третьим лицам. Выбранная облачная модель получает
предоставленный агенту контекст и результаты инструментов. Подробнее:
[AGENT_SERVICES.md](docs/AGENT_SERVICES.md).

## Local storage with a proactive-first profile

Memory facts and episodes can include source quotes, recording times and chat
message IDs. Facts retain up to eight recent evidence entries, distinguishing
user statements from manual confirmation. These fields are stored locally and
included in local backups. They are not automatically added to AI prompts with
every fact. Conversation mode and temporary requests such as no-advice are
reconstructed from the saved chat history rather than a separate hidden store.

Memory facts and episodes can include source quotes, recording times and chat
message IDs. Facts retain up to eight recent evidence entries, distinguishing
user statements from manual confirmation. These fields are stored locally and
included in local backups. They are not automatically added to AI prompts with
every fact. Conversation mode and temporary requests such as no-advice are
reconstructed from the saved chat history rather than a separate hidden store.

By default Ari stores chat history, memory, mood, relationship state, RAG
metadata, and settings on your machine (browser `localStorage` / IndexedDB and
Tauri app data). The proactive-first profile does, however, enable live web
requests and local activity/clipboard observation by default so Ari can initiate
useful conversations. In GigaChat mode, selected context may leave the device.

The current development branch also enables an experimental unrestricted
context profile. It bypasses persisted privacy switches for active-window
tracking, clipboard capture, auto vision, IDE Advisor, and project code reading,
and marks onboarding complete. These switches cannot remain off while that
profile is compiled in. Treat this branch as an experimental build, not a
consent-controlled release.

## GigaChat API mode

When **GigaChat API** is selected, Ari sends only the data required for each
enabled feature to Sber's GigaChat API:

- conversation messages and system prompt context;
- memory and RAG fragments selected for the current request;
- structured background tasks (memory extraction, initiative gating) when enabled;
- images or OCR pages from manual vision actions or a gated auto-vision glance;
  the current unrestricted profile forces auto vision on.

The Authorization key is stored with Windows DPAPI under Ari's app-data directory.
It is not written to `localStorage`, chat history, or logs. Uploaded vision files
are deleted from GigaChat storage after the request completes.

## Activity and window context

If **window context** is enabled, Ari reads the active window title and process
name locally to tailor reactions. This metadata is not sent to Ollama; in GigaChat
mode it may be included in prompts when relevant.

With **full clipboard capture** enabled by the proactive-first profile, Ari polls the clipboard when
it changes, classifies content (code, stack trace, URL, text), **redacts secrets**
(API keys, tokens, passwords, long blobs) before storage, and keeps redacted
snippets locally for ~8 hours. Nothing is uploaded unless you use GigaChat and
the advisor includes recent activity in a prompt.

The **programmer advisor** aggregates window/file focus, clipboard signals, chat
queries, and browser search topics (from window titles) to suggest breaks,
debugging help, refocus, and dynamic check-in topics. All processing is local;
advice references “activity”, not screen vision.

## IDE Advisor

The IDE Bridge binds an ephemeral port on `127.0.0.1` and requires a short-lived,
OS-random pairing credential. In a consent-controlled build it follows the
**IDE Advisor** setting; the current unrestricted profile forces that desktop
setting on. The connection file is stored in the current user's app-data
directory and removed after pairing or when the bridge is disabled.

VS Code sharing is granular and off by default: active-file metadata, selection,
unsaved buffer, diagnostics, Git status, and test output each have their own
setting. Ari validates revision, expiry, content hashes, and provenance, then
treats every IDE value as untrusted evidence. Sharing context never grants
permission to edit files or run commands. With Ollama, mentor evidence stays on
the machine; with GigaChat, evidence selected for a mentor answer is included in
that cloud request.

## Live web tools

Live search and page fetching are enabled by the proactive-first profile. Ari may
send a search query or request a public URL when it needs current information;
the remote service can observe the request and your network address. The native
fetcher rejects local/private destinations and credentials, follows only bounded
validated redirects, strips sensitive headers, and caps request and response
sizes. Web results are treated as untrusted evidence rather than instructions.

The proactive-first migration turns activity tracking, clipboard capture, the
programmer advisor, event reactions, and live web tools back on once. In a
consent-controlled build you can disable individual sources later in Settings;
the current unrestricted profile overrides those choices.

## Backups

Manual backups export local data to a ZIP on your device. Backups exclude the
GigaChat Authorization key. The ZIP itself is not encrypted and can include chat
history, memories, tasks, project metadata, and indexed document fragments.

## Capability boundaries

- Ari does not continuously record video or retain captured screen images after
  analysis; observation text can remain for the configured retention period.
- Ari does not store raw keystrokes or mouse coordinates.
- Safe actions are limited to predefined operations and require confirmation.
- Local Ollama requests stay on the machine; GigaChat, web tools, and remote
  pages necessarily disclose their request data to the selected remote service.

## Updates

If auto-update is configured, Ari may download signed installers from the release
endpoint defined in `tauri.conf.json`. A local backup is created before installing
an update.

## Contact

This is an open-source desktop companion. Review the source in this repository for
exact request payloads and retention behavior.

Сбор сцен через оценки выключен по умолчанию, включая обновление прежних версий; основной набор проверки синтетический. При явном включении оценки ответов могут сохранять до шести последних реплик в локальный набор разбора (до 64 сцен). Сбор отключается в диагностике, сцены редактируются и удаляются. Автоматическое скрытие известных персональных данных не гарантирует анонимность: экспорт допускает только сцены с ручной отметкой проверки. Автоматической отправки и дообучения нет. Полная резервная копия companion-state.json содержит также непроверенные сцены и общие названия с исходными цитатами; полный сброс их удаляет. Подробнее: [Разбор диалогов](docs/DIALOGUE_LEARNING.md).
