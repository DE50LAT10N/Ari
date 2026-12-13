import { randomUUID } from 'node:crypto';
import { object, text, number, list, enumeration, validate, ServiceError, executeOnce } from '../shared/runtime.mjs';

const bounded = (minimum, maximum) => ({ type: 'number', minimum, maximum });
const entityKinds = ['goal', 'task', 'plan', 'habit', 'reflection', 'experiment'];
const status = enumeration('open', 'active', 'paused', 'done', 'dismissed');
const timestamp = { anyOf: [{ type: 'string', format: 'date-time' }, number], description: 'Prefer ISO 8601 with explicit timezone offset. Numeric Unix milliseconds are for compatibility; do not calculate them mentally.' };
export const entitySchema = object({
  id: text, kind: enumeration(...entityKinds), title: text, status,
  notes: { type: 'string', maxLength: 12000 }, goalId: text, taskIds: list(text),
  dueAt: timestamp, reminderAt: timestamp, date: text, progress: bounded(0, 100),
  priority: bounded(0, 1), estimateMinutes: bounded(1, 1440),
  nextAction: text, implementationIntention: text, obstacle: text, copingPlan: text,
  outcome: text, reviewAt: timestamp, metric: text, hypothesis: text,
  habitId: text, baseline: text, target: text, measurement: text,
  timeBlocks: list(object({ taskId: text, startAt: timestamp, endAt: timestamp })),
  recurrence: object({ everyDays: bounded(1, 365), time: text }),
}, ['kind', 'title', 'status']);
const tools = [
  ['productivity.get', 'Read one entity by exact ID, including completed history.', object({ id: text })],
  ['productivity.remind', 'Create a reminder with an explicit future date. Prefer this focused operation for a request to remind. Use an ISO 8601 date-time with timezone; the service calculates milliseconds and persists the scheduled task.', object({ title: text, at: timestamp, goalId: text, notes: text }, ['title', 'at'])],
  ['productivity.overview', 'Goals, tasks, plans, habits, reflections, experiments and active Pomodoro. Pagination is by offset.', object({ offset: number, limit: bounded(1, 100), kind: enumeration(...entityKinds) }, [])],
  ['productivity.save', 'Create or replace an entity. For edits supply id and all fields to retain from overview; omitted optional fields are cleared. Connect tasks to goals, plan time blocks, record next action, obstacle/coping plan and experiment outcomes. Interpret methods and dates yourself. Recurrence describes intention; explicitly schedule the next reminder after an occurrence.', entitySchema],
  ['productivity.remove', 'Delete an entity and detach references. Prefer status=dismissed for history.', object({ id: text })],
  ['productivity.focus', 'Start, pause, resume, finish or stop a persistent Pomodoro. Duration and breaks are chosen by the agent with the user, not inferred by rules. A completed timer produces an event; next phase starts only by command.', object({ action: enumeration('start', 'pause', 'resume', 'finish', 'stop'), taskId: text, goalId: text, intention: text, minutes: bounded(1, 240), breakMinutes: bounded(1, 120), phase: enumeration('focus', 'break'), outcome: text }, ['action'])],
  ['productivity.events', 'Poll durable due reminders, plan reviews and focus transitions. Delivery is at least once until ack. Snoozing changes reminderAt with productivity.save.', object({}, [])],
  ['productivity.resolve_event', 'Deliberately dismiss an obsolete event or defer its next consideration. Record the reason; this does not claim user delivery or change task completion.', object({ id: text, outcome: enumeration('dismissed', 'deferred'), reason: text, resumeAt: timestamp }, ['id', 'outcome', 'reason'])],
  ['productivity.ack', 'Acknowledge events only after delivery to the user or an explicit decision to defer. Events survive restart.', object({ ids: list(text) })],
];
export const productivityTools = tools.map(([name, description, inputSchema]) => ({ name, description, inputSchema }));
export const initialProductivity = { version: 1, entities: [], timer: null, sessions: [], events: [], receipts: {} };

function event(state, key, type, data, now) {
  if (!state.events.some(item => item.key === key)) state.events.push({ id: randomUUID(), key, type, data, at: now, acknowledged: false });
}
export function advanceProductivity(state, now) {
  for (const entity of state.entities.filter(item => !['done', 'dismissed', 'paused'].includes(item.status))) {
    for (const field of ['reminderAt', 'reviewAt']) {
      if (entity[field] && entity[field] <= now) event(state, `${entity.id}:${field}:${entity[field]}`, field, entity, now);
    }
  }
  if (state.timer?.status === 'running' && state.timer.endsAt <= now) {
    state.timer.status = 'completed';
    state.timer.completedAt = now;
    event(state, `timer:${state.timer.id}`, 'focus_completed', state.timer, now);
  }
}

function checkReferences(state, entity) {
  const requireId = (id, kind) => { if (id && !state.entities.some(item => item.id === id && item.kind === kind)) throw new ServiceError(`Unknown ${kind}: ${id}`, 409); };
  requireId(entity.goalId, 'goal');
  requireId(entity.habitId, 'habit');
  for (const id of entity.taskIds ?? []) requireId(id, 'task');
  for (const block of entity.timeBlocks ?? []) {
    requireId(block.taskId, 'task');
    if (block.endAt <= block.startAt) throw new ServiceError('Time block ends before start');
  }
}

export function productivityCommand(state, request, now = Date.now()) {
  const definition = productivityTools.find(tool => tool.name === request.tool);
  if (!definition) throw new ServiceError('Unknown productivity tool', 404);
  validate(definition.inputSchema, request.arguments);
  advanceProductivity(state, now);
  const args = request.arguments;
  const toTimestamp = value => typeof value === 'string' ? Date.parse(value) : value;
  const handlers = {
    'productivity.remind': () => executeOnce(state, request, () => {
      const reminderAt = toTimestamp(args.at);
      if (!(reminderAt > now)) throw new ServiceError('Reminder must be in the future; use the runtime date and ISO timestamp with timezone');
      const entity = { id: randomUUID(), kind: 'task', title: args.title, status: 'open', reminderAt,
        ...(args.goalId ? { goalId: args.goalId } : {}), ...(args.notes ? { notes: args.notes } : {}), createdAt: now, updatedAt: now };
      checkReferences(state, entity); state.entities.push(entity); return entity;
    }),
    'productivity.get': () => {
      const entity = state.entities.find(item => item.id === args.id);
      if (!entity) throw new ServiceError('Entity not found', 404);
      return entity;
    },
    'productivity.overview': () => {
      const entities = state.entities.filter(item => !args.kind || item.kind === args.kind);
      const offset = Math.floor(args.offset ?? 0), limit = Math.floor(args.limit ?? 50);
      return { entities: entities.slice(offset, offset + limit), total: entities.length, nextOffset: offset + limit < entities.length ? offset + limit : null, timer: state.timer, recentSessions: state.sessions.slice(-10) };
    },
    'productivity.save': () => executeOnce(state, request, () => {
      const existing = state.entities.find(item => item.id === args.id);
      if (existing && existing.kind !== args.kind) throw new ServiceError('Entity kind is immutable', 409);
      const entity = { ...args, ...(existing?.legacy ? { legacy: existing.legacy } : {}), id: existing?.id ?? args.id ?? randomUUID(), createdAt: existing?.createdAt ?? now, updatedAt: now };
      for (const field of ['dueAt', 'reminderAt', 'reviewAt']) if (entity[field] !== undefined) entity[field] = toTimestamp(entity[field]);
      for (const field of ['reminderAt', 'reviewAt']) {
        if (entity[field] !== undefined && entity[field] !== existing?.[field] && entity[field] <= now) throw new ServiceError(`${field} must be in the future; use current runtime date and an ISO timestamp with timezone`);
      }
      entity.timeBlocks = entity.timeBlocks?.map(block => ({ ...block, startAt: toTimestamp(block.startAt), endAt: toTimestamp(block.endAt) }));
      checkReferences(state, entity);
      state.entities = [...state.entities.filter(item => item.id !== entity.id), entity];
      return entity;
    }),
    'productivity.remove': () => executeOnce(state, request, () => {
      if (!state.entities.some(item => item.id === args.id)) throw new ServiceError('Entity not found', 404);
      state.entities = state.entities.filter(item => item.id !== args.id).map(item => ({ ...item,
        ...(item.goalId === args.id ? { goalId: undefined } : {}), ...(item.habitId === args.id ? { habitId: undefined } : {}), taskIds: item.taskIds?.filter(id => id !== args.id), timeBlocks: item.timeBlocks?.filter(block => block.taskId !== args.id) }));
      if (state.timer?.taskId === args.id) delete state.timer.taskId;
      if (state.timer?.goalId === args.id) delete state.timer.goalId;
      return { removed: args.id };
    }),
    'productivity.focus': () => executeOnce(state, request, () => {
      const actions = {
        start: () => {
          if (state.timer && ['running', 'paused'].includes(state.timer.status)) throw new ServiceError('Finish or stop the active timer first', 409);
          if (!args.minutes || !args.intention) throw new ServiceError('Starting requires minutes and intention');
          checkReferences(state, { goalId: args.goalId, taskIds: args.taskId ? [args.taskId] : [] });
          if (state.timer) state.sessions.push(state.timer);
          state.timer = { id: randomUUID(), status: 'running', phase: args.phase ?? 'focus', startedAt: now, endsAt: now + args.minutes * 60000,
            minutes: args.minutes, breakMinutes: args.breakMinutes ?? 5, taskId: args.taskId, goalId: args.goalId, intention: args.intention };
        },
        pause: () => { if (state.timer?.status !== 'running') throw new ServiceError('Timer is not running', 409); state.timer.remainingMs = Math.max(0, state.timer.endsAt - now); state.timer.status = 'paused'; },
        resume: () => { if (state.timer?.status !== 'paused') throw new ServiceError('Timer is not paused', 409); state.timer.endsAt = now + state.timer.remainingMs; state.timer.status = 'running'; },
        finish: () => { if (!state.timer) throw new ServiceError('No active timer', 409); state.timer.status = 'completed'; state.timer.outcome = args.outcome; state.timer.completedAt = now; },
        stop: () => { if (!state.timer) throw new ServiceError('No active timer', 409); state.timer.status = 'stopped'; state.timer.outcome = args.outcome; state.timer.completedAt = now; },
      };
      actions[args.action]();
      return state.timer;
    }),
    'productivity.events': () => ({ events: state.events.filter(item => !item.acknowledged && (!item.resumeAt || item.resumeAt <= now)).slice(0, 50), timer: state.timer }),
    'productivity.resolve_event': () => executeOnce(state, request, () => {
      const item = state.events.find(event => event.id === args.id);
      if (!item) throw new ServiceError('Event not found', 404);
      const resumeAt = toTimestamp(args.resumeAt);
      if (args.outcome === 'deferred' && !(resumeAt > now)) throw new ServiceError('Deferred event needs a future resumeAt');
      Object.assign(item, { resolution: args.outcome, reason: args.reason, ...(args.outcome === 'dismissed' ? { acknowledged: true } : { resumeAt }) });
      return item;
    }),
    'productivity.ack': () => executeOnce(state, request, () => {
      for (const item of state.events) if (args.ids.includes(item.id)) item.acknowledged = true;
      return { acknowledged: args.ids };
    }),
  };
  return handlers[request.tool]();
}
