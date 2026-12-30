import { addDays } from '@/lib/dates';
import { shownTitle } from '@/lib/photo';
import { hourlySlots, ruleOccursOn } from '@/lib/rules';
import { compareStrings, isAhead } from '@/lib/today-view';
import type { PlannerData, Rule, Task } from '@/lib/types';

// Напоминания — одноразовые уведомления на конкретные дата и время. Время и дата входят в id,
// поэтому смена времени — это отмена старого и постановка нового. Напоминание приходит один раз.

/** category — набор кнопок уведомления. */
export type Reminder = { id: string; title: string; date: string; time: string; category: string };
/** У поставленных до кнопок категории нет. alarmClock — поставлено «как будильник». channel — категория Android, от неё звук. */
export type ScheduledReminder = {
  id: string;
  title: string;
  category: string | null;
  alarmClock: boolean;
  channel: string | null;
};

/** Набор кнопок «+15 мин · +1 час · Сделано» — у задач без повтора. */
export const REMINDER_CATEGORY = 'reminder';
/** У повтора по дням «Сделано · +15 мин · Убрать»: «+1 час» ушёл — Android показывает не больше трёх кнопок. */
export const REPEAT_CATEGORY = 'repeat';
/** У «каждые N часов» «Сделано · Убрать»: отложить нечего, следующий раз и так скоро. */
export const HOURLY_CATEGORY = 'hourly';
/** У «каждый час» на один день только «Сделано»: оно и так закрывает дело целиком. */
export const HOURLY_ONCE_CATEGORY = 'hourly-once';

/** Повторы по дням планируем на 14 дней вперёд, начиная с сегодня; дальше дотянет следующее открытие. */
export const REMINDER_HORIZON_DAYS = 14;
/** «Каждые N часов» — на 3 дня: будильников у приложения не бесконечно. */
export const HOURLY_HORIZON_DAYS = 3;
/** На одно правило — не больше 100: иначе «каждые 15 минут» вытеснит остальные задачи. */
export const HOURLY_MAX_PER_RULE = 100;
/** Ближайшие; Android держит до 500 будильников на приложение. */
export const MAX_REMINDERS = 200;

function momentKey(date: string, time: string): string {
  return `${date}T${time}`;
}

type Moment = { date: string; time: string };

type HourlyRule = Extract<Rule, { kind: 'hourly' }>;

/** Следующий раз после date + time: позже в тот же день или первый раз следующего дня. */
function nextSlot(rule: HourlyRule, date: string, time: string): string {
  const slots = hourlySlots(rule);
  const later = slots.find((slot) => slot > time);
  if (later !== undefined) return momentKey(date, later);
  return momentKey(addDays(date, 1), slots[0] ?? time);
}

/** Что должно стоять в уведомлениях сейчас: ближайшие первыми, не больше MAX_REMINDERS. */
export function planReminders(data: Pick<PlannerData, 'tasks' | 'rules'>, now: Moment): Reminder[] {
  const from = momentKey(now.date, now.time);
  const planned: Reminder[] = [];
  const add = (id: string, title: string, moment: Moment, category: string) => {
    if (momentKey(moment.date, moment.time) > from) planned.push({ id, title, ...moment, category });
  };

  for (const task of data.tasks) {
    if (task.done || task.date === null || task.time === undefined) continue;
    const moment = { date: task.date, time: task.time };
    // Экземпляр повтора — кнопки повтора, пока правило живо
    const repeat = task.ruleId !== undefined && data.rules.some((r) => r.id === task.ruleId && r.active);
    const category = repeat ? REPEAT_CATEGORY : REMINDER_CATEGORY;
    add(`t:${task.id}:${momentKey(task.date, task.time)}`, shownTitle(task), moment, category);
  }

  for (const rule of data.rules) {
    if (!rule.active) continue;
    if (rule.kind === 'hourly') {
      planHourly(rule, now, add);
      continue;
    }
    if (rule.time === undefined) continue;
    for (let i = 0; i < REMINDER_HORIZON_DAYS; i++) {
      const date = addDays(now.date, i);
      if (!ruleOccursOn(rule, date)) continue;
      // Экземпляр в этот день есть — сделанный или нет, его покрывают задачи
      if (data.tasks.some((t) => t.ruleId === rule.id && t.date === date)) continue;
      add(`r:${rule.id}:${momentKey(date, rule.time)}`, shownTitle(rule), { date, time: rule.time }, REPEAT_CATEGORY);
    }
  }

  planned.sort(
    (a, b) => compareStrings(momentKey(a.date, a.time), momentKey(b.date, b.time)) || compareStrings(a.id, b.id),
  );
  return planned.slice(0, MAX_REMINDERS);
}

function planHourly(
  rule: HourlyRule,
  now: Moment,
  add: (id: string, title: string, moment: Moment, category: string) => void,
): void {
  const from = momentKey(now.date, now.time);
  const title = shownTitle(rule);
  const category = rule.oneDay === true ? HOURLY_ONCE_CATEGORY : HOURLY_CATEGORY;
  let count = 0;
  for (let i = 0; i < HOURLY_HORIZON_DAYS; i++) {
    const date = addDays(now.date, i);
    if (date < rule.startDate) continue;
    // На один день — только в свой
    if (rule.oneDay === true && date !== rule.startDate) break;
    for (const slot of hourlySlots(rule)) {
      const key = momentKey(date, slot);
      // Считаем только будущие: прошедшие add и так не ставит
      if (count >= HOURLY_MAX_PER_RULE || key <= from) continue;
      // На этот раз уже нажали «Сделано»
      if (rule.doneSlot !== undefined && key <= rule.doneSlot) continue;
      count++;
      add(`h:${rule.id}:${key}`, title, { date, time: slot }, category);
    }
  }
}

/**
 * Что отменить и что поставить, чтобы запланированное совпало с planned.
 * Другая категория или её нет — переставляем: так уведомления получат нужные кнопки.
 * Все наши теперь «как будильник»: старые, поставленные обычным способом, переставляются один раз.
 */
export function diffReminders(
  planned: readonly Reminder[],
  scheduled: readonly ScheduledReminder[],
  channel: string,
): { cancel: string[]; schedule: Reminder[] } {
  const wanted = new Map(planned.map((r) => [r.id, r]));
  const kept = new Set<string>();
  const cancel: string[] = [];
  for (const s of scheduled) {
    const w = wanted.get(s.id);
    const same =
      w !== undefined &&
      w.title === s.title &&
      s.category === w.category &&
      s.alarmClock &&
      s.channel === channel; // сменили звук — ставим заново
    if (same) kept.add(s.id);
    else cancel.push(s.id);
  }
  return { cancel, schedule: planned.filter((r) => !kept.has(r.id)) };
}

/** Куда вести по тапу на уведомление: экран и id задачи или правила, которое подсветить. */
export type RevealTarget = { screen: 'today' | 'ahead'; id: string };

// Во времени есть «:», поэтому не split(':'): t:<id задачи>:2026-10-18T15:00, r:<id правила>:…,
// h:<id правила «каждые N часов»>:…. Хвост :n<k> был у повторов «донимания» (убрано 2026-12-21):
// разбираем его, чтобы такие уведомления, оставшиеся в телефоне, отменились и ушли из шторки
const REMINDER_ID = /^([trh]):([^:]+):(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::n\d+)?$/;

/** Разобранный id напоминания: задача (t), правило (r) или «каждые N часов» (h), день и основное время. */
export type ReminderRef = { kind: 't' | 'r' | 'h'; id: string; date: string; time: string };

function refKind(kind: string): ReminderRef['kind'] {
  return kind === 't' ? 't' : kind === 'h' ? 'h' : 'r';
}

/** null — id не наш. */
export function parseReminderId(reminderId: string): ReminderRef | null {
  const [, kind, id, date, time] = REMINDER_ID.exec(reminderId) ?? [];
  if (kind === undefined || id === undefined || date === undefined || time === undefined) return null;
  return { kind: refKind(kind), id, date, time };
}

/** Задача, про которую уведомление: сама задача или экземпляр повтора в этот день. У h задач нет. */
export function reminderTask(ref: ReminderRef, tasks: readonly Task[]): Task | undefined {
  if (ref.kind === 'h') return undefined;
  return ref.kind === 't'
    ? tasks.find((t) => t.id === ref.id)
    : tasks.find((t) => t.ruleId === ref.id && t.date === ref.date);
}

/** Уведомление всё ещё про несделанную задачу с этими днём и временем. */
export function isCurrent(task: Task | undefined, ref: ReminderRef): task is Task {
  return task !== undefined && !task.done && task.date === ref.date && task.time === ref.time;
}

/** «Каждые N часов»: уведомление устарело, если раз отметили, правило поменяли или уже начался следующий раз. */
function hourlyStale(ref: ReminderRef, rules: readonly Rule[], now: string): boolean {
  const rule = rules.find((r) => r.id === ref.id);
  if (rule?.kind !== 'hourly' || !rule.active) return true;
  const key = momentKey(ref.date, ref.time);
  if (rule.doneSlot !== undefined && key <= rule.doneSlot) return true;
  if (!hourlySlots(rule).includes(ref.time)) return true;
  return nextSlot(rule, ref.date, ref.time) <= now;
}

// Тихая карточка «Убрать навсегда» после «Сделано» у повтора (этап 22, убрана на этапе 23):
// s:<id правила>:2026-10-18. Разбираем, только чтобы оставшиеся в шторке ушли, а их кнопка сработала
const OFFER_ID = /^s:([^:]+):(\d{4}-\d{2}-\d{2})$/;

/** null — не старая карточка «Убрать навсегда». */
export function parseOfferId(id: string): { ruleId: string; date: string } | null {
  const [, ruleId, date] = OFFER_ID.exec(id) ?? [];
  if (ruleId === undefined || date === undefined) return null;
  return { ruleId, date };
}

/** Какие из показанных в шторке уже не про дело. Чужие id не трогаем. */
export function staleShown(
  shownIds: readonly string[],
  data: Pick<PlannerData, 'tasks' | 'rules'>,
  now: Moment,
): string[] {
  return shownIds.filter((shownId) => {
    if (parseOfferId(shownId) !== null) return true; // старые карточки больше не нужны
    const ref = parseReminderId(shownId);
    if (ref === null) return false;
    if (ref.kind === 'h') return hourlyStale(ref, data.rules, momentKey(now.date, now.time));
    const task = reminderTask(ref, data.tasks);
    if (task !== undefined) return !isCurrent(task, ref);
    if (ref.kind === 't') return true; // задачу удалили
    // Экземпляра повтора нет — уведомление живо, пока правило напоминает в это время
    return !data.rules.some((r) => r.id === ref.id && r.active && r.time === ref.time);
  });
}

function taskTarget(task: Task, today: string): RevealTarget | null {
  if (task.date === today || (task.date === null && !task.done)) return { screen: 'today', id: task.id };
  if (isAhead(task, today)) return { screen: 'ahead', id: task.id };
  return null; // прошлый день или сделанная будущая — на экранах её нет
}

/** null — по уведомлению больше нечего показать: приложение просто открывается. */
export function reminderTarget(
  reminderId: string,
  data: Pick<PlannerData, 'tasks' | 'rules' | 'today'>,
): RevealTarget | null {
  const ref = parseReminderId(reminderId);
  if (ref === null) return null;
  const task = reminderTask(ref, data.tasks);
  if (task !== undefined) return taskTarget(task, data.today);
  // Экземпляра повтора ещё нет (а у «каждые N часов» их не бывает) — показываем правило в «Повторяется»
  if (ref.kind !== 't' && data.rules.some((r) => r.id === ref.id && r.active)) {
    return { screen: 'ahead', id: ref.id };
  }
  return null;
}
