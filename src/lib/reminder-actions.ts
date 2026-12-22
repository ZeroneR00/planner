import type { Changes } from '@/lib/changes';
import { shiftMoment } from '@/lib/dates';
import { isCurrent, parseOfferId, parseReminderId, reminderTask } from '@/lib/reminders';
import { hourlySlots } from '@/lib/rules';
import { placeInDay, toggleDone, withTime } from '@/lib/task-actions';
import { MINUTE_STEP } from '@/lib/time-grid';
import type { PlannerData, Rule, Task } from '@/lib/types';

// Кнопки в уведомлении: «+15 мин», «+1 час», «Сделано», у повторов — «Убрать». Срабатывают в шторке,
// приложение не открывают. Какие кнопки у какого уведомления — категории в reminders.ts.

export const REMINDER_ACTIONS = ['snooze15', 'snooze60', 'done', 'stop'] as const;
export type ReminderAction = (typeof REMINDER_ACTIONS)[number];

const SNOOZE_MINUTES: Record<Exclude<ReminderAction, 'done' | 'stop'>, number> = { snooze15: 15, snooze60: 60 };

export function isReminderAction(id: string): id is ReminderAction {
  return (REMINDER_ACTIONS as readonly string[]).includes(id);
}

/** now + minutes с округлением вверх до 5 минут (как сетка ⏰, MINUTE_STEP); за полночь — следующий день. */
export function snoozeMoment(date: string, time: string, minutes: number): { date: string; time: string } {
  const from = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const rounded = Math.ceil((from + minutes) / MINUTE_STEP) * MINUTE_STEP;
  return shiftMoment(date, time, rounded - from);
}

function snooze(data: PlannerData, task: Task, minutes: number, nowTime: string, nowIso: string): Changes {
  const moment = snoozeMoment(data.today, nowTime, minutes);
  const { order, shifted } = placeInDay(data.tasks, moment.date, moment.time, task.id);
  if (moment.date === task.date) {
    return { putTasks: [withTime({ ...task, order, updatedAt: nowIso }, moment.time), ...shifted] };
  }
  // За полночь — как перенос на другой день в правке: повтор и «вернулась» снимаются
  const { missedOn, ruleId, ...rest } = task;
  const moved: Task = { ...rest, date: moment.date, order, updatedAt: nowIso };
  return { putTasks: [withTime(moved, moment.time), ...shifted] };
}

/** Повтор, про который уведомление: t: — правило экземпляра, r: и h: — само правило, s: — карточка этапа 22. */
function reminderRule(data: PlannerData, reminderId: string): Rule | undefined {
  const offer = parseOfferId(reminderId);
  const ref = parseReminderId(reminderId);
  const ruleId =
    offer !== null ? offer.ruleId : ref?.kind === 't' ? data.tasks.find((t) => t.id === ref.id)?.ruleId : ref?.id;
  return ruleId === undefined ? undefined : data.rules.find((r) => r.id === ruleId);
}

/**
 * «Убрать» из шторки: правило выключаем, а не удаляем — на него ссылается история. Несделанный сегодняшний
 * экземпляр удаляем: иначе он стал бы обычной задачей и его уведомление осталось бы в шторке. Сделанный
 * остаётся в истории без повтора — как после «Остановить» во «Впереди» (stopRule).
 */
export function stopFromReminder(data: PlannerData, rule: Rule, nowIso: string): Changes {
  const today = data.tasks.filter((t) => t.ruleId === rule.id && t.date === data.today);
  const done = today.filter((t) => t.done).map(({ ruleId, ...rest }) => ({ ...rest, updatedAt: nowIso }));
  const open = today.filter((t) => !t.done).map((t) => t.id);
  return {
    putRules: [{ ...rule, active: false }],
    ...(done.length > 0 ? { putTasks: done } : {}),
    ...(open.length > 0 ? { removeTasks: open } : {}),
  };
}

/**
 * Кнопка из уведомления. data — уже после смены дня (startDay). nowTime — 'HH:MM', nowIso — для updatedAt.
 * null — уведомление устарело (задачи нет, сделана, время или день уже другие): так же повторное
 * нажатие или двойная доставка (слушатель + фоновая задача) ничего не меняют.
 */
export function reminderActionChanges(
  data: PlannerData,
  reminderId: string,
  action: ReminderAction,
  nowTime: string,
  nowIso: string,
): Changes | null {
  if (action === 'stop') {
    // «Убрать» — про дело, а не про этот раз: устаревшее время не мешает. Уже убрано — ничего
    const rule = reminderRule(data, reminderId);
    if (rule === undefined || !rule.active) return null;
    if (rule.kind === 'hourly' && rule.oneDay === true) return null; // разовое: кнопки нет, «Сделано» и так закрывает
    return stopFromReminder(data, rule, nowIso);
  }
  const ref = parseReminderId(reminderId);
  if (ref === null) return null;
  if (ref.kind === 'h') {
    const rule = data.rules.find((r) => r.id === ref.id);
    const slot = `${ref.date}T${ref.time}`;
    if (action !== 'done' || rule?.kind !== 'hourly' || !rule.active) return null;
    if (rule.doneSlot !== undefined && slot <= rule.doneSlot) return null;
    // На один день — разовое дело: «Сделано» закрывает его целиком
    if (rule.oneDay === true) return { removeRules: [rule.id] };
    // «Сделано» — хватит на сегодня: отметка на последний раз этого дня, завтра снова с утра
    const slots = hourlySlots(rule);
    const done: Rule = { ...rule, doneSlot: `${ref.date}T${slots[slots.length - 1] ?? ref.time}` };
    return { putRules: [done] };
  }
  const task = reminderTask(ref, data.tasks);
  if (!isCurrent(task, ref)) return null;
  if (action === 'done') return toggleDone(task, nowIso);
  return snooze(data, task, SNOOZE_MINUTES[action], nowTime, nowIso);
}
