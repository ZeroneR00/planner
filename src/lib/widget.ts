import { applyChanges, type Changes } from '@/lib/changes';
import { copy } from '@/lib/copy';
import { addDays, formatDayWeekday, formatTime } from '@/lib/dates';
import { shownTitle } from '@/lib/photo';
import { rollover, rolloverChanges } from '@/lib/rollover';
import { toggleDone } from '@/lib/task-actions';
import { resolveTheme, type ThemeChoice } from '@/lib/theme-choice';
import { todayView } from '@/lib/today-view';
import type { PlannerData, Task } from '@/lib/types';
import { palettes, type Palette } from '@/theme';

// Виджеты на рабочем столе: JS считает снимок, модуль jarvis-widget хранит его и рисует без JS

/** Фоновая задача, которую запускает кружок на виджете; то же имя в WidgetActionReceiver.kt. */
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
};

/** light / dark — для «Как в телефоне»; у выбранной темы они одинаковые. */
export type WidgetData = { light: WidgetColors; dark: WidgetColors; texts: WidgetTexts; days: WidgetDay[] };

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

export function widgetData(data: PlannerData, choice: ThemeChoice, now: string): WidgetData {
  return {
    light: widgetColors(palettes[resolveTheme(choice, 'light')]),
    dark: widgetColors(palettes[resolveTheme(choice, 'dark')]),
    texts: TEXTS,
    days: widgetDays(data, now),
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

/** Очередь отметок из модуля. Битый JSON → [], неверные записи пропускаем. */
export function parseWidgetActions(json: string): WidgetAction[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  return Array.isArray(raw) ? raw.filter(isWidgetAction) : [];
}
