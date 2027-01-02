import { removeAdded } from '@/lib/added';
import { applyChanges, type Changes } from '@/lib/changes';
import { editText, emptyDraft, resolveWhen, type When } from '@/lib/composer';
import { copy } from '@/lib/copy';
import { addDays, formatDayWeekday, formatTime } from '@/lib/dates';
import { shownTitle } from '@/lib/photo';
import { rollover, rolloverChanges } from '@/lib/rollover';
import { spokenWhen } from '@/lib/reply';
import type { Settings } from '@/lib/settings';
import { addTask, toggleDone } from '@/lib/task-actions';
import { resolveTheme } from '@/lib/theme-choice';
import { todayView } from '@/lib/today-view';
import type { PlannerData, Task } from '@/lib/types';
import { palettes, type Palette } from '@/theme';

// Виджеты на рабочем столе: JS считает снимок, модуль jarvis-widget хранит его и рисует без JS

/** Фоновая задача, которую запускают кружок на виджете и плашка записи; то же имя в HeadlessRunner. */
export const WIDGET_TASK = 'JarvisWidgetActions';

/** Сколько дней в снимке: в полночь при закрытом приложении виджет сам показывает следующий. */
export const WIDGET_DAYS = 7;

/** ref — `task:<id>` или `rule:<id>`: у экземпляра повтора на будущий день id ещё нет. */
export type WidgetRow = { ref: string; title: string; time: string | null; repeat: boolean; done: boolean };

/** header — «ср, 23 декабря». */
export type WidgetDay = { date: string; header: string; rows: WidgetRow[] };

/** Цвета — int ARGB, как Color в Android. */
export type WidgetColors = {
  bg: number;
  text: number;
  secondary: number; // время, ↻, счётчики
  done: number; // зачёркнутое
  accent: number; // заливка отмеченного кружка
  mark: number; // галочка в нём
  ring: number; // рамка пустого кружка и номера
  ringFill: number; // фон пустого кружка: прозрачный, кроме «Стикеров»
  now: number; // блок «Сейчас»
  nowText: number;
  nowSecondary: number;
  nowEyebrow: number; // «• СЕЙЧАС»
  nowDone: number; // большой кружок в «Сейчас»
  surface: number; // плашка записи
  danger: number; // ✕ на ней
};

/** {n} подставляет виджет. */
export type WidgetTexts = {
  title: string;
  now: string;
  empty: string;
  more: string;
  doneCount: string;
  open: string;
  toggle: string;
  // Плашка записи с рабочего стола
  mic: string;
  add: string;
  listening: string;
  stop: string;
  cancel: string;
  send: string;
  placeholder: string;
  saving: string;
  saved: string;
  noTitle: string;
  notHeard: string;
  noAccess: string;
  offline: string;
  failed: string;
  // Окошко после записи
  edit: string;
  remove: string;
  removed: string;
  back: string;
  close: string;
  // Строка в шторке
  rowOne: string;
  rowFew: string;
  rowMany: string;
  rowNext: string;
  rowEmpty: string;
  rowHide: string;
};

/** light / dark — для «Как в телефоне»; у выбранной темы они одинаковые. quickRow — показывать ли строку в шторке. */
export type WidgetData = {
  light: WidgetColors;
  dark: WidgetColors;
  texts: WidgetTexts;
  days: WidgetDay[];
  quickRow: boolean;
};

/** Тап по кружку: done — каким дело должно стать (не «переключить»: двойной тап не путает). at — мс. */
export type WidgetAction = { ref: string; date: string; done: boolean; at: number };

const TEXTS: WidgetTexts = {
  title: copy.today.title,
  now: copy.today.now,
  empty: copy.today.empty,
  more: copy.widget.more,
  doneCount: copy.widget.doneCount,
  open: copy.widget.open,
  toggle: copy.widget.toggle,
  mic: copy.voice.start,
  add: copy.widget.add,
  listening: copy.voice.listening,
  stop: copy.voice.stop,
  cancel: copy.voice.cancelLabel,
  send: copy.composer.send,
  placeholder: copy.composer.placeholder,
  saving: copy.widget.saving,
  saved: copy.added.saved,
  noTitle: copy.reply.noTitle,
  notHeard: copy.voice.notHeard,
  noAccess: copy.voice.noAccess,
  offline: copy.voice.offline,
  failed: copy.voice.failed,
  edit: copy.added.edit,
  remove: copy.added.remove,
  removed: copy.added.removed,
  back: copy.undo.back,
  close: copy.added.close,
  rowOne: copy.widget.rowOne,
  rowFew: copy.widget.rowFew,
  rowMany: copy.widget.rowMany,
  rowNext: copy.widget.rowNext,
  rowEmpty: copy.widget.rowEmpty,
  rowHide: copy.widget.rowHide,
};

/** '#RRGGBB' или '#RRGGBBAA' → знаковый 32-битный ARGB. */
export function argb(hex: string): number {
  const rgb = parseInt(hex.slice(1, 7), 16);
  const alpha = hex.length === 9 ? parseInt(hex.slice(7, 9), 16) : 0xff;
  return ((alpha << 24) | rgb) | 0;
}

export function widgetRef(task: Task): string {
  return task.ruleId === undefined ? `task:${task.id}` : `rule:${task.ruleId}`;
}

function widgetColors(p: Palette): WidgetColors {
  return {
    bg: argb(p.bg),
    text: argb(p.text),
    secondary: argb(p.textSecondary),
    done: argb(p.textDone),
    accent: argb(p.accent),
    mark: argb(p.mark),
    ring: argb(p.checkBorder),
    ringFill: argb(p.checkFill),
    now: argb(p.now),
    nowText: argb(p.nowText),
    nowSecondary: argb(p.nowSecondary),
    nowEyebrow: argb(p.nowEyebrow),
    nowDone: argb(p.nowDone),
    surface: argb(p.surface),
    danger: argb(p.danger),
  };
}

/** Данные, какими они станут в день date: смена дня без записи в базу. */
function simulateDay(data: PlannerData, date: string, now: string): PlannerData {
  let n = 0;
  const diff = rollover({ tasks: data.tasks, rules: data.rules, today: date, now, makeId: () => `sim-${n++}` });
  return applyChanges({ ...data, today: date }, rolloverChanges(diff));
}

// Как в «Сегодня»: «Сейчас», несделанные по порядку, потом сделанные
function dayRows(data: PlannerData): WidgetRow[] {
  const view = todayView(data);
  const items = view.now === null ? view.rest : [view.now, ...view.rest];
  return items.map(({ task }) => ({
    ref: widgetRef(task),
    title: shownTitle(task),
    time: task.time === undefined ? null : formatTime(task.time),
    repeat: task.ruleId !== undefined,
    done: task.done,
  }));
}

/** Сегодня и следующие дни: вчерашнее несделанное уходит в стикеры, повторы встают по часам — как в базе. */
export function widgetDays(data: PlannerData, now: string, count = WIDGET_DAYS): WidgetDay[] {
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(data.today, i);
    return { date, header: formatDayWeekday(date), rows: dayRows(simulateDay(data, date, now)) };
  });
}

export function widgetData(
  data: PlannerData,
  settings: Pick<Settings, 'theme' | 'quickRow'>,
  now: string,
): WidgetData {
  return {
    light: widgetColors(palettes[resolveTheme(settings.theme, 'light')]),
    dark: widgetColors(palettes[resolveTheme(settings.theme, 'dark')]),
    texts: TEXTS,
    days: widgetDays(data, now),
    quickRow: settings.quickRow,
  };
}

/** Отметка с виджета → Changes. null — дела нет (перенесли, удалили, день прошёл) или оно уже такое. */
export function widgetActionChanges(data: PlannerData, action: WidgetAction): Changes | null {
  const id = action.ref.slice(action.ref.indexOf(':') + 1);
  const byRef = action.ref.startsWith('task:')
    ? (t: Task) => t.id === id
    : action.ref.startsWith('rule:')
      ? (t: Task) => t.ruleId === id
      : null;
  if (byRef === null) return null;
  const task = data.tasks.find((t) => t.date === action.date && t.done !== action.done && byRef(t));
  return task === undefined ? null : toggleDone(task, new Date(action.at).toISOString());
}

function isWidgetAction(value: unknown): value is WidgetAction {
  if (typeof value !== 'object' || value === null) return false;
  const a = value as Record<string, unknown>;
  return (
    typeof a.ref === 'string' &&
    typeof a.date === 'string' &&
    typeof a.done === 'boolean' &&
    typeof a.at === 'number'
  );
}

/**
 * Запись с рабочего стола: что сказали или напечатали на плашке. date и time — когда это было:
 * «завтра» считается от них, даже если до базы дошло на следующий день.
 * replaces — «Изменить» в окошке: id прежней записи, её убираем, только когда записали новую.
 */
export type WidgetCapture = {
  id: string;
  text: string;
  spoken: boolean;
  date: string;
  time: string;
  replaces?: string;
};

/** «Убрать» в окошке: id записи. Идёт в той же очереди, поэтому всегда после самой записи. */
export type WidgetRemoval = { kind: 'remove'; id: string };

export type WidgetEntry = WidgetCapture | WidgetRemoval;

export function isRemoval(entry: WidgetEntry): entry is WidgetRemoval {
  return 'kind' in entry;
}

/**
 * Id дела известны заранее: плашка просит убрать запись, даже если JS её ещё не разобрал.
 * Первый — у самой записи (задачи или правила), второй — у экземпляра повтора на сегодня.
 */
export function captureIds(id: string): () => string {
  let n = 0;
  return () => (n++ === 0 ? id : `${id}-task`);
}

/** Что показать на плашке. noTitle — сказали только «завтра»: плашка даёт дописать. */
export type CaptureResult = { kind: 'added'; title: string; when: string } | { kind: 'noTitle' };

/** Тот же разбор, что у поля в приложении. */
export function captureWhen(c: WidgetCapture): When {
  return resolveWhen(editText(emptyDraft, c.text, c.date, c.time), c.date, c.time);
}

export function captureResult(c: WidgetCapture, when: When): CaptureResult {
  if (when.title === '') return { kind: 'noTitle' };
  return { kind: 'added', title: when.title, when: spokenWhen(when, c.date) };
}

/**
 * Новое дело в дне, когда его записали: если день уже прошёл, дальше решит смена дня.
 * «Изменить» — прежнее уходит в тех же Changes: двух дел не бывает ни на миг.
 */
export function captureChanges(data: PlannerData, c: WidgetCapture, when: When, now: string): Changes {
  const removed = c.replaces === undefined ? null : removeAdded(data, c.replaces);
  const rest = removed === null ? data : applyChanges(data, removed);
  return { ...removed, ...addTask({ ...rest, today: c.date }, when, now, captureIds(c.id)) };
}

/**
 * Названия нет, а дописать некому — плашку закрыли: текст стикером как есть, мысль не теряется.
 * null — это была правка: прежняя запись цела, добавлять нечего.
 */
export function rawCaptureChanges(data: PlannerData, c: WidgetCapture, now: string): Changes | null {
  if (c.replaces !== undefined) return null;
  const when: When = { title: c.text.trim(), date: null, repeat: null, time: null, fromText: false };
  return addTask(data, when, now, captureIds(c.id));
}

function isWidgetEntry(value: unknown): value is WidgetEntry {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Record<string, unknown>;
  if (typeof c.id !== 'string') return false;
  if ('kind' in c) return c.kind === 'remove';
  return (
    typeof c.text === 'string' &&
    c.text.trim() !== '' &&
    typeof c.spoken === 'boolean' &&
    typeof c.date === 'string' &&
    typeof c.time === 'string' &&
    (c.replaces === undefined || typeof c.replaces === 'string')
  );
}

function parseList<T>(json: string, isItem: (value: unknown) => value is T): T[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  return Array.isArray(raw) ? raw.filter(isItem) : [];
}

/** Очередь отметок из модуля. Битый JSON → [], неверные записи пропускаем. */
export function parseWidgetActions(json: string): WidgetAction[] {
  return parseList(json, isWidgetAction);
}

/** Очередь записей с рабочего стола и «Убрать» к ним — по порядку. */
export function parseWidgetCaptures(json: string): WidgetEntry[] {
  return parseList(json, isWidgetEntry);
}
