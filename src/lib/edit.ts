import type { Changes } from '@/lib/changes';
import { addedHint, whenHint, type Draft, type Hint, type When } from '@/lib/composer';
import { copy } from '@/lib/copy';
import { formatDayBrief } from '@/lib/dates';
import { shownTitle } from '@/lib/photo';
import { nextRuleDate, ruleOccursOn } from '@/lib/rules';
import { addTask, firstOrder, placeInDay, ruleInstance, withPhoto, withTime } from '@/lib/task-actions';
import type { PlannerData, RepeatPattern, Rule, Task } from '@/lib/types';

// Правка задачи по тапу. Итог сравниваем с тем, как было в начале правки (origin), меняем только
// то, что изменили в правке, и применяем к текущей задаче: действия во время правки не откатываются.

// Что правим. Тап по экземпляру повтора правит правило — для всех будущих дней
export type EditTarget =
  | { kind: 'task'; taskId: string }
  // taskId — экземпляр на сегодня; null — правку начали из «Повторяется», а экземпляра нет
  | { kind: 'rule'; ruleId: string; taskId: string | null };
// origin — как было до правки; photo — снимок задачи или правила: в правке его не меняют
export type EditState = { target: EditTarget; origin: When; photo?: string };

function patternOf(rule: Rule): RepeatPattern {
  switch (rule.kind) {
    case 'daily':
      return { kind: rule.kind };
    case 'weekdays':
      return { kind: rule.kind };
    case 'weekly':
      return { kind: rule.kind, weekdays: rule.weekdays };
    case 'monthly':
      return { kind: rule.kind, monthDay: rule.monthDay };
    case 'yearly':
      return { kind: rule.kind, month: rule.month, monthDay: rule.monthDay };
    case 'interval':
      return { kind: rule.kind, days: rule.days };
    case 'hourly':
      return {
        kind: rule.kind,
        minutes: rule.minutes,
        from: rule.from,
        to: rule.to,
        ...(rule.oneDay === true ? { oneDay: true } : {}),
      };
  }
}

export function startEdit(data: PlannerData, task: Task): { edit: EditState; draft: Draft } {
  const rule =
    task.date !== null && task.ruleId !== undefined
      ? data.rules.find((r) => r.id === task.ruleId && r.active)
      : undefined;
  const target: EditTarget =
    rule !== undefined
      ? { kind: 'rule', ruleId: rule.id, taskId: task.id }
      : { kind: 'task', taskId: task.id };
  return rule !== undefined
    ? editFor(target, rule.title, task.date, patternOf(rule), rule.time ?? null, rule.photo)
    : editFor(target, task.title, task.date, null, task.time ?? null, task.photo);
}

/** Правка из «Повторяется»: день — сегодня, если есть экземпляр, иначе ближайший день правила. */
export function startRuleEdit(data: PlannerData, rule: Rule): { edit: EditState; draft: Draft } {
  const instance = data.tasks.find((t) => t.ruleId === rule.id && t.date === data.today);
  const date = instance?.date ?? nextRuleDate(rule, data.today);
  const target: EditTarget = { kind: 'rule', ruleId: rule.id, taskId: instance?.id ?? null };
  return editFor(target, rule.title, date, patternOf(rule), rule.time ?? null, rule.photo);
}

function editFor(
  target: EditTarget,
  title: string,
  date: string | null,
  repeat: RepeatPattern | null,
  time: string | null,
  photo: string | undefined,
): { edit: EditState; draft: Draft } {
  const edit: EditState = { target, origin: { title, date, repeat, time, fromText: false } };
  return {
    edit: withPhoto(edit, photo),
    draft: {
      // В поле — только название: день на бегунке, время на ⏰
      text: title,
      date: { manual: true, value: date },
      // Весь шаблон, а не вид: «каждое 31-е», открытое 30 ноября, не станет 30-м, а дни недели — те же
      repeat: { manual: true, value: repeat },
      time: { manual: true, value: time },
    },
  };
}

// Время берём из правки: when.time без дня всегда null, поэтому в стикерах времени не остаётся.
// Первой — сама задача, за ней — сдвинутые, если она встала по часам
function editedTask(data: PlannerData, task: Task, when: When, origin: When, now: string): Task[] {
  if (when.date === origin.date) {
    if (task.date !== null) {
      const edited = withTime({ ...task, title: when.title, updatedAt: now }, when.time);
      // Время стёрли или не меняли — место прежнее
      if (when.time === null || when.time === (task.time ?? null)) return [edited];
      const { order, shifted } = placeInDay(data.tasks, task.date, when.time, task.id);
      return [{ ...edited, order }, ...shifted];
    }
    // Как при переносе из Кармана: смена дня заменяет старый пропуск повтора только у вернувшегося (missedOn),
    // иначе в Кармане оказалось бы два экземпляра одного повтора
    const { missedOn, ruleId, ...rest } = task;
    return [{ ...rest, title: when.title, updatedAt: now }];
  }
  // Перенос = «надо сделать тогда»: отметка «сделано» снимается
  const { missedOn, ruleId, doneAt, ...rest } = task;
  const { order, shifted } =
    when.date === null
      ? { order: firstOrder(data.tasks, null), shifted: [] }
      : placeInDay(data.tasks, when.date, when.time, task.id);
  const moved: Task = { ...rest, title: when.title, date: when.date, done: false, order, updatedAt: now };
  return [withTime(moved, when.time), ...shifted];
}

function saveTask(
  data: PlannerData,
  task: Task,
  when: When,
  origin: When,
  now: string,
  makeId: () => string,
): Changes {
  if (when.repeat !== null) {
    // Без самой задачи: иначе она могла бы попасть в сдвинутые, а put побеждает remove — и она бы вернулась
    const rest = { ...data, tasks: data.tasks.filter((t) => t.id !== task.id) };
    return { removeTasks: [task.id], ...addTask(rest, when, now, makeId, task.photo) };
  }
  return { putTasks: editedTask(data, task, when, origin, now) };
}

function saveRule(
  data: PlannerData,
  rule: Rule,
  instance: Task | undefined,
  when: When,
  origin: When,
  now: string,
  makeId: () => string,
): Changes {
  // «Один раз» или «В карман»: правило выключаем, а не удаляем — на него ссылается история
  if (when.date === null || when.repeat === null) {
    const stopped: Rule = { ...rule, active: false };
    if (instance === undefined) {
      return { putRules: [stopped], ...addTask(data, { ...when, repeat: null }, now, makeId, rule.photo) };
    }
    const { ruleId, ...plain } = instance;
    return { putRules: [stopped], putTasks: editedTask(data, plain, when, origin, now) };
  }
  const same = when.date === origin.date && when.repeat.kind === origin.repeat?.kind;
  // Собираем заново, а не спредом rule: при смене вида остались бы поля старого вида
  const next = withPhoto(
    withTime<Rule>(
      {
        ...when.repeat,
        id: rule.id,
        title: when.title,
        startDate: same ? rule.startDate : when.date,
        active: true,
      },
      when.time,
    ),
    rule.photo,
  );
  const current = data.tasks.find((t) => t.ruleId === rule.id && t.date === data.today);
  if (current !== undefined) {
    if (current.done || ruleOccursOn(next, data.today)) {
      const instance = withTime({ ...current, title: when.title, updatedAt: now }, when.time);
      if (when.time === null || when.time === (current.time ?? null)) {
        return { putRules: [next], putTasks: [instance] };
      }
      const { order, shifted } = placeInDay(data.tasks, data.today, when.time, current.id);
      return { putRules: [next], putTasks: [{ ...instance, order }, ...shifted] };
    }
    // Повтор увели с сегодня: несделанный экземпляр уходит, сделанный остаётся историей
    return { putRules: [next], removeTasks: [current.id] };
  }
  if (!ruleOccursOn(next, data.today)) return { putRules: [next] };
  return { putRules: [next], putTasks: ruleInstance(data, next, now, makeId) };
}

/** Changes правки; null — задачу или правило уже убрали. */
export function saveEdit(
  data: PlannerData,
  edit: EditState,
  when: When,
  now: string,
  makeId: () => string,
): Changes | null {
  const { target, origin } = edit;
  const task = target.taskId === null ? undefined : data.tasks.find((t) => t.id === target.taskId);
  if (target.kind === 'task') return task === undefined ? null : saveTask(data, task, when, origin, now, makeId);
  const rule = data.rules.find((r) => r.id === target.ruleId);
  return rule === undefined ? null : saveRule(data, rule, task, when, origin, now, makeId);
}

/** Строка над полем в правке — без «понял из текста». */
export function editHint(when: When, today: string, forRule: boolean): Hint {
  if (when.date === null) {
    return { accent: false, parts: [{ text: copy.composer.editToPocket, icon: 'arrowRight' }] };
  }
  const hint = whenHint({ ...when, fromText: false }, today);
  if (!forRule || when.repeat === null) return hint;
  return { ...hint, parts: [...hint.parts, { text: copy.composer.forAllRepeats }] };
}

/** Строка над полем после правки — до следующей буквы. */
export function savedHint(edit: EditState, when: When, today: string, remindersOff = false): Hint {
  if (edit.target.kind === 'rule') {
    const text = when.date !== null && when.repeat !== null ? copy.composer.savedRule : copy.composer.repeatStopped;
    return { accent: false, parts: [{ text }] };
  }
  if (when.repeat === null && when.date === edit.origin.date) {
    return { accent: false, parts: [{ text: copy.composer.saved }] };
  }
  return addedHint(when, today, remindersOff);
}

/** Текст плашки «Вернуть» после правки: только если задачу перенесли на другой день. */
export function editUndoText(edit: EditState, when: When, today: string): string | null {
  if (edit.target.kind !== 'task' || when.date === edit.origin.date || when.date === null) return null;
  return copy.undo.moved(formatDayBrief(when.date, today), shownTitle({ title: when.title, photo: edit.photo }));
}
