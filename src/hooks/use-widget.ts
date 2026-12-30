import { NativeModule, requireOptionalNativeModule } from 'expo';
import { useEffect } from 'react';

import { applyChanges, type Changes } from '@/lib/changes';
import { nowIso } from '@/lib/dates';
import { loadData, startDay, writeChanges, type Db } from '@/lib/db';
import type { ThemeChoice } from '@/lib/theme-choice';
import type { When } from '@/lib/composer';
import type { Env, PlannerData } from '@/lib/types';
import {
  captureChanges,
  captureResult,
  captureWhen,
  parseWidgetActions,
  parseWidgetCaptures,
  rawCaptureChanges,
  widgetActionChanges,
  widgetData,
  type CaptureResult,
  type WidgetAction,
  type WidgetCapture,
} from '@/lib/widget';

// Единственное место с модулем JarvisWidget: снимок дел для виджетов, отметки кружком
// и записи с рабочего стола

type WidgetEvents = {
  /** Плашка начала слушать: Джарвису пора замолчать. */
  onCaptureStart(): void;
};

declare class JarvisWidgetModule extends NativeModule<WidgetEvents> {
  setData(json: string): void;
  /** JSON-массив WidgetAction; очередь в модуле очищается. */
  takeActions(): string;
  /** JSON-массив WidgetCapture; очередь в модуле очищается. */
  takeCaptures(): string;
  /** Показать итог на плашке. false — её уже нет на экране. */
  captureDone(id: string, json: string): boolean;
}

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

function takeCaptures(): WidgetCapture[] {
  if (native === null) return [];
  try {
    return parseWidgetCaptures(native.takeCaptures());
  } catch (error) {
    if (__DEV__) console.warn('[виджет]', error);
    return [];
  }
}

function showResult(id: string, result: CaptureResult): boolean {
  try {
    return native?.captureDone(id, JSON.stringify(result)) ?? false;
  } catch (error) {
    if (__DEV__) console.warn('[виджет]', error);
    return false;
  }
}

/** Плашка начала слушать — например, чтобы оборвать прошлый ответ голосом. */
export function onCaptureStart(listener: () => void): void {
  native?.addListener('onCaptureStart', listener);
}

/** Запись с рабочего стола и как её поняли; when === null — названия нет. */
export type Captured = { capture: WidgetCapture; when: When | null };

function applyCaptures(db: Db, data: PlannerData, captures: readonly WidgetCapture[], env: Env): Captured[] {
  let next = data;
  const write = (changes: Changes) => {
    writeChanges(db, changes);
    next = applyChanges(next, changes);
  };
  return captures.map((capture) => {
    const when = captureWhen(capture);
    const result = captureResult(capture, when);
    if (result.kind === 'added') {
      write(captureChanges(next, capture, when, env.now, env.makeId));
      showResult(capture.id, result);
      return { capture, when };
    }
    // Плашка на экране — даст дописать и пришлёт заново, поэтому не записываем
    if (!showResult(capture.id, result)) write(rawCaptureChanges(next, capture, env.now, env.makeId));
    return { capture, when: null };
  });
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
 * Отметки кружком и записи с рабочего стола → база. null — очереди пусты, база не менялась.
 * Иначе — данные после смены дня и всех правок. Синхронно: два вызова не перемешаются.
 */
export function runWidgetActions(db: Db, env: Env): { data: PlannerData; captured: Captured[] } | null {
  const actions = takeActions();
  const captures = takeCaptures();
  if (actions.length === 0 && captures.length === 0) return null;
  if (__DEV__) console.log(`[виджет] отметок с виджета: ${actions.length}, записей: ${captures.length}`);
  // До смены дня: дело, отмеченное в 23:59, иначе уехало бы в стикеры.
  // После — экземпляр повтора, которого в базе ещё не было: виджет показал его заранее
  const before = apply(db, loadData(db, env.today), actions);
  // Записи — тоже до смены дня: сказанное вчера «на сегодня» она сама уберёт в стикеры
  const captured = applyCaptures(db, before.data, captures, env);
  return { data: apply(db, startDay(db, env), before.left).data, captured };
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
