import { requireOptionalNativeModule } from 'expo';
import { useEffect } from 'react';

import { applyChanges } from '@/lib/changes';
import { nowIso } from '@/lib/dates';
import { loadData, startDay, writeChanges, type Db } from '@/lib/db';
import type { ThemeChoice } from '@/lib/theme-choice';
import type { Env, PlannerData } from '@/lib/types';
import { parseWidgetActions, widgetActionChanges, widgetData, type WidgetAction } from '@/lib/widget';

// Единственное место с модулем JarvisWidget: снимок дел для виджетов и отметки кружком с рабочего стола

type JarvisWidgetModule = {
  setData(json: string): void;
  /** JSON-массив WidgetAction; очередь в модуле очищается. */
  takeActions(): string;
};

// Expo Go и старая сборка без модуля: виджетов нет, всё молча ничего не делает
const native = requireOptionalNativeModule<JarvisWidgetModule>('JarvisWidget');
if (__DEV__) console.log(`[виджет] модуль ${native === null ? 'не найден — сборка без виджетов' : 'есть'}`);

/** Положить на виджеты снимок дел на неделю: виджет перерисуется сразу. */
export function pushWidget(data: PlannerData, choice: ThemeChoice): void {
  if (native === null) return;
  try {
    native.setData(JSON.stringify(widgetData(data, choice, nowIso())));
  } catch (error) {
    // Приложение не должно падать из-за виджета
    if (__DEV__) console.warn('[виджет]', error);
  }
}

function takeActions(): WidgetAction[] {
  if (native === null) return [];
  try {
    return parseWidgetActions(native.takeActions());
  } catch (error) {
    if (__DEV__) console.warn('[виджет]', error);
    return [];
  }
}

// Сначала база, потом память — как commit. Не применилось — вернём, попробуем после смены дня
function apply(db: Db, data: PlannerData, actions: readonly WidgetAction[]) {
  let next = data;
  const left: WidgetAction[] = [];
  for (const action of actions) {
    const changes = widgetActionChanges(next, action);
    if (changes === null) {
      left.push(action);
      continue;
    }
    writeChanges(db, changes);
    next = applyChanges(next, changes);
  }
  return { data: next, left };
}

/**
 * Отметки кружком с виджета → база. null — очередь пуста, база не менялась.
 * Иначе — данные после смены дня и отметок. Синхронно: два вызова не перемешаются.
 */
export function runWidgetActions(db: Db, env: Env): PlannerData | null {
  const actions = takeActions();
  if (actions.length === 0) return null;
  if (__DEV__) console.log(`[виджет] отметок с виджета: ${actions.length}`);
  // До смены дня: дело, отмеченное в 23:59, иначе уехало бы в стикеры.
  // После — экземпляр повтора, которого в базе ещё не было: виджет показал его заранее
  const before = apply(db, loadData(db, env.today), actions);
  return apply(db, startDay(db, env), before.left).data;
}

// Фоновая задача кружка идёт в том же JS, что и открытое приложение, — сообщает ему, что база другая
const listeners = new Set<() => void>();

export function onWidgetChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitWidgetChanged(): void {
  for (const listener of listeners) listener();
}

/** Держит виджеты в согласии с делами и темой. */
export function useWidget(data: PlannerData, choice: ThemeChoice): void {
  useEffect(() => {
    pushWidget(data, choice);
  }, [data, choice]);
}
