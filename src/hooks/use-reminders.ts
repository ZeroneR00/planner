import {
  AndroidAudioContentType,
  AndroidAudioUsage,
  AndroidImportance,
  DEFAULT_ACTION_IDENTIFIER,
  SchedulableTriggerInputTypes,
  addNotificationResponseReceivedListener,
  cancelScheduledNotificationAsync,
  clearLastNotificationResponse,
  deleteNotificationChannelAsync,
  dismissNotificationAsync,
  getAllScheduledNotificationsAsync,
  getLastNotificationResponse,
  getPermissionsAsync,
  getPresentedNotificationsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationCategoryAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  type NotificationPermissionsStatus,
  type NotificationResponse,
} from 'expo-notifications';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { pushWidget } from '@/hooks/use-widget';
import { applyChanges } from '@/lib/changes';
import { copy } from '@/lib/copy';
import { localDateTime, nowIso, nowTime, today } from '@/lib/dates';
import { loadSettings, startDay, writeChanges, type Db } from '@/lib/db';
import { makeId } from '@/lib/id';
import { isReminderAction, reminderActionChanges, type ReminderAction } from '@/lib/reminder-actions';
import {
  HOURLY_CATEGORY,
  HOURLY_ONCE_CATEGORY,
  REMINDER_CATEGORY,
  REPEAT_CATEGORY,
  diffReminders,
  planReminders,
  staleShown,
} from '@/lib/reminders';
import type { Settings } from '@/lib/settings';
import { soundChannel, soundFile } from '@/lib/sounds';
import type { PlannerData } from '@/lib/types';

// Единственное место с expo-notifications. Какие напоминания должны стоять, решает reminders.ts

/** От чего зависит категория уведомлений, то есть звук. */
type Sound = Pick<Settings, 'sound' | 'voice'>;

// «Как будильник» (setAlarmClock): Android не откладывает его в Doze. Обычный точный будильник
// телефон, долго лежавший с погашенным экраном, копит и выдаёт пачкой — например, на зарядке.
// Подробности — DECISIONS.md, 2026-12-29
const DELIVERY = 'alarmClock' as const;
/** Тихий канал карточки «Убрать навсегда» (этап 22, убрана на этапе 23) — удаляем из настроек. */
const OLD_OFFER_CHANNEL_ID = 'offers';

// Уведомление показываем и при открытом приложении
setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// Синхронизации хука и кнопок уведомления идут по одной в общей очереди: план считается
// в момент запуска, поэтому лишний запуск ничего не меняет
let chain: Promise<void> = Promise.resolve();

function enqueue(job: () => Promise<void>): Promise<void> {
  chain = chain.then(async () => {
    try {
      await job();
    } catch (error) {
      // Приложение не должно падать из-за уведомлений
      if (__DEV__) console.warn('[напоминания]', error);
    }
  });
  return chain;
}

// Спрашиваем не чаще раза за запуск: после «Запретить» не дёргаем человека при каждой правке.
// Второй раз Android сам разрешает спросить один раз, а потом больше не показывает вопрос
let askedThisLaunch = false;

// На Android 13+ пакет до первого вопроса отвечает status: 'denied' (уведомления у нового приложения
// ещё выключены), поэтому «запретил» — это «не выдано и спросить нельзя», а не status
function refused(p: NotificationPermissionsStatus): boolean {
  return !p.granted && (!p.canAskAgain || askedThisLaunch);
}

/**
 * Категория под выбранный звук. Прежние не удаляем: вместе с категорией Android убрал бы из шторки
 * уже пришедшие напоминания.
 */
async function ensureChannel({ sound, voice }: Sound): Promise<string> {
  const id = soundChannel(sound, voice);
  if (Platform.OS !== 'android') return id;
  const file = soundFile(sound, voice);
  await setNotificationChannelAsync(id, {
    name: copy.reminders.channel(copy.sounds.names[sound]),
    importance: AndroidImportance.HIGH,
    ...(file !== null && {
      sound: `${file}.wav`,
      audioAttributes: {
        usage: AndroidAudioUsage.NOTIFICATION,
        contentType: AndroidAudioContentType.SONIFICATION,
      },
    }),
  });
  // Канала может и не быть — тогда ничего
  await deleteNotificationChannelAsync(OLD_OFFER_CHANNEL_ID).catch(() => undefined);
  return id;
}

const APP_PACKAGE = 'com.zeroner00.planner'; // как android.package в app.json

/** Системные настройки категории выбранного звука: громкость, вибрация. Не вышло — настройки приложения. */
export async function openReminderSound(sound: Sound): Promise<void> {
  try {
    // Канала может ещё не быть (ни одной задачи со временем) — без него экран канала не откроется
    const channel = await ensureChannel(sound);
    if (Platform.OS !== 'android') throw new Error('Настройки канала есть только на Android');
    await Linking.sendIntent('android.settings.CHANNEL_NOTIFICATION_SETTINGS', [
      { key: 'android.provider.extra.APP_PACKAGE', value: APP_PACKAGE },
      { key: 'android.provider.extra.CHANNEL_ID', value: channel },
    ]);
  } catch (error) {
    if (__DEV__) console.warn('[напоминания] настройки канала', error);
    await Linking.openSettings().catch(() => undefined);
  }
}

/** Канал к этому времени уже создан: на Android 13 без канала системный вопрос не появляется. */
async function ensureAllowed(ask: boolean): Promise<boolean> {
  const current = await getPermissionsAsync();
  if (current.granted) return true;
  // Из фона не спрашиваем — показать вопрос негде; спросит приложение, когда его откроют
  if (!ask || refused(current)) return false;
  askedThisLaunch = true;
  return (await requestPermissionsAsync()).granted;
}

// Кнопки регистрируем один раз за запуск JS, до первой постановки
let categoryReady = false;

async function ensureCategory(): Promise<void> {
  if (categoryReady) return;
  const titles: Record<ReminderAction, string> = {
    snooze15: copy.reminders.snoozeShort,
    snooze60: copy.reminders.snoozeLong,
    done: copy.reminders.done,
    stop: copy.reminders.stop,
  };
  const buttons = (actions: ReminderAction[]) =>
    actions.map((identifier) => ({
      identifier,
      buttonTitle: titles[identifier],
      options: { opensAppToForeground: false }, // тихая кнопка: приложение не открывается
    }));
  await setNotificationCategoryAsync(REMINDER_CATEGORY, buttons(['snooze15', 'snooze60', 'done']));
  await setNotificationCategoryAsync(REPEAT_CATEGORY, buttons(['done', 'snooze15', 'stop']));
  await setNotificationCategoryAsync(HOURLY_CATEGORY, buttons(['done', 'stop']));
  await setNotificationCategoryAsync(HOURLY_ONCE_CATEGORY, buttons(['done']));
  categoryReady = true;
}

/**
 * Включили строку в шторке — без разрешения её не видно: спросить, а если система больше не спрашивает,
 * открыть настройки приложения. Появится она сама, когда человек вернётся на экран.
 */
export async function askNotifications(sound: Sound): Promise<void> {
  try {
    await ensureChannel(sound); // без категории вопрос не появляется
    const current = await getPermissionsAsync();
    if (current.granted) return;
    if (!current.canAskAgain) await Linking.openSettings();
    else await requestPermissionsAsync();
  } catch (error) {
    if (__DEV__) console.warn('[напоминания] разрешение', error);
  }
}

/** Разрешены ли уведомления прямо сейчас, без вопроса, — для ответа голосом. */
export async function remindersAllowed(): Promise<boolean> {
  return (await getPermissionsAsync()).granted;
}

/** Категория поставленного; у части триггеров expo её нет. */
function channelOf(trigger: unknown): string | null {
  if (typeof trigger !== 'object' || trigger === null || !('channelId' in trigger)) return null;
  return typeof trigger.channelId === 'string' ? trigger.channelId : null;
}

/** Способ доставки поставленного: у триггера expo — объединение типов, delivery есть только у даты. */
function deliveryOf(trigger: unknown): string | null {
  if (typeof trigger !== 'object' || trigger === null || !('delivery' in trigger)) return null;
  return typeof trigger.delivery === 'string' ? trigger.delivery : null;
}

/** Ставит и отменяет уведомления по задачам и повторам, убирает из шторки устаревшие. true — уведомления выключены. */
async function sync(data: Pick<PlannerData, 'tasks' | 'rules'>, sound: Sound, ask: boolean): Promise<boolean> {
  const now = { date: today(), time: nowTime() };
  const planned = planReminders(data, now);
  const scheduled = (await getAllScheduledNotificationsAsync()).map((r) => ({
    id: r.identifier,
    title: r.content.title ?? '',
    category: r.content.categoryIdentifier ?? null,
    alarmClock: deliveryOf(r.trigger) === DELIVERY,
    channel: channelOf(r.trigger),
  }));
  // Нечего ставить — не спрашиваем, но запрет помним: иначе первая задача со временем
  // после пустого списка не показала бы «уведомления выключены»
  const channel = soundChannel(sound.sound, sound.voice);
  if (planned.length > 0) await ensureChannel(sound);
  const allowed =
    planned.length === 0 ? !refused(await getPermissionsAsync()) : await ensureAllowed(ask);
  const { cancel, schedule } = diffReminders(allowed ? planned : [], scheduled, channel);
  for (const id of cancel) await cancelScheduledNotificationAsync(id);
  if (schedule.length > 0) await ensureCategory();
  for (const r of schedule) {
    await scheduleNotificationAsync({
      identifier: r.id,
      content: { title: r.title, categoryIdentifier: r.category },
      trigger: {
        type: SchedulableTriggerInputTypes.DATE,
        date: localDateTime(r.date, r.time),
        channelId: channel,
        delivery: DELIVERY,
      },
    });
  }
  if (__DEV__) {
    // Для проверки на телефоне: доходит ли способ доставки до Android и обратно
    const after = await getAllScheduledNotificationsAsync();
    const alarms = after.filter((r) => deliveryOf(r.trigger) === DELIVERY).length;
    console.log(`[напоминания] поставлено ${after.length}, из них будильником ${alarms}`);
  }
  // Сделали, убрали или перенесли — висящее уведомление больше не нужно
  const shown = (await getPresentedNotificationsAsync()).map((n) => n.request.identifier);
  for (const id of staleShown(shown, data, now)) await dismissNotificationAsync(id);
  return !allowed;
}

/** Уведомления по этим данным — в общей очереди. Для фоновых задач: кнопок уведомления и виджета. */
export function syncReminders(data: Pick<PlannerData, 'tasks' | 'rules'>, sound: Sound): Promise<void> {
  return enqueue(async () => {
    await sync(data, sound, false);
  });
}

/**
 * Кнопка из уведомления: и из фоновой задачи, и из слушателя при живом приложении.
 * Смена дня, расчёт и запись — синхронно, без await: два вызова не перемешаются,
 * второй увидит уже записанное и ничего не сделает. Шторку и будильники поправит sync.
 */
export async function runReminderAction(db: Db, reminderId: string, action: ReminderAction): Promise<void> {
  const data = startDay(db, { today: today(), now: nowIso(), makeId });
  const changes = reminderActionChanges(data, reminderId, action, nowTime(), nowIso());
  if (changes !== null) writeChanges(db, changes);
  const next = changes === null ? data : applyChanges(data, changes);
  // «Сделано» из шторки видно на виджете. До await: фоновая задача закроет базу после него
  const settings = loadSettings(db);
  if (changes !== null) pushWidget(next, settings);
  await syncReminders(next, settings);
}

/** Держит уведомления в согласии с задачами и повторами. off — человек запретил уведомления. */
export function useReminders(data: PlannerData, settings: Settings): { off: boolean } {
  const { tasks, rules } = data;
  const { sound, voice } = settings;
  const [off, setOff] = useState(false);
  const latest = useRef({ data: { tasks, rules }, sound: { sound, voice } });

  const resync = useCallback(() => {
    void enqueue(async () => {
      setOff(await sync(latest.current.data, latest.current.sound, true));
    });
  }, []);

  useEffect(() => {
    latest.current = { data: { tasks, rules }, sound: { sound, voice } };
    resync();
  }, [tasks, rules, sound, voice, resync]);

  // Возврат в приложение дотягивает горизонт повторов и подхватывает разрешение из настроек
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') resync();
    });
    return () => subscription.remove();
  }, [resync]);

  return { off };
}

/** Тап по уведомлению — и запустивший приложение, и пока оно открыто. onTap получает id напоминания. */
export function useReminderTaps(onTap: (reminderId: string) => void): void {
  const latest = useRef(onTap);
  useEffect(() => {
    latest.current = onTap;
  }, [onTap]);

  useEffect(() => {
    // Кнопки в уведомлении — не «открыть задачу», их ведёт useReminderActions
    const handle = (response: NotificationResponse) => {
      if (response.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER) return;
      latest.current(response.notification.request.identifier);
    };
    // Приложение запустили тапом по уведомлению. Стираем, чтобы при перемонтировании не сработало снова
    const launch = getLastNotificationResponse();
    if (launch !== null) {
      clearLastNotificationResponse();
      handle(launch);
    }
    const subscription = addNotificationResponseReceivedListener(handle);
    return () => subscription.remove();
  }, []);
}

/**
 * Кнопки уведомления, пока JS приложения жив. При закрытом приложении их ведёт фоновая задача
 * (reminder-task.ts). Тихие кнопки приложение не запускают, поэтому getLastNotificationResponse не нужен.
 */
export function useReminderActions(db: Db, onChanged: () => void): void {
  const latest = useRef(onChanged);
  useEffect(() => {
    latest.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    const subscription = addNotificationResponseReceivedListener((response) => {
      const action = response.actionIdentifier;
      if (!isReminderAction(action)) return;
      runReminderAction(db, response.notification.request.identifier, action)
        .then(() => latest.current())
        .catch((error: unknown) => {
          if (__DEV__) console.warn('[напоминания]', error);
        });
    });
    return () => subscription.remove();
  }, [db]);
}
