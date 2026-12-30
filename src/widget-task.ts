import { openDatabaseSync } from 'expo-sqlite';
import { AppRegistry } from 'react-native';

import { ensureVoice } from '@/hooks/use-jarvis-voice';
import { remindersAllowed, syncReminders } from '@/hooks/use-reminders';
import { hush, sayAndWait } from '@/hooks/use-reply';
import {
  emitWidgetChanged,
  onCaptureStart,
  pushWidget,
  runWidgetActions,
  type Captured,
} from '@/hooks/use-widget';
import { copy } from '@/lib/copy';
import { nowIso, today } from '@/lib/dates';
import { DB_NAME, loadSettings, migrate } from '@/lib/db';
import { makeId } from '@/lib/id';
import { addedReply } from '@/lib/reply';
import type { Settings } from '@/lib/settings';
import { WIDGET_TASK } from '@/lib/widget';

// Начала ответа идут по кругу, как в приложении; с каждого запуска — заново, с разного места
let picks = Date.now() % 6;

/** Ответ голосом на последнюю надиктованную запись; на напечатанное молчим — и так смотришь на экран. */
async function replyTo(captured: readonly Captured[], settings: Settings): Promise<void> {
  const last = captured.findLast(({ capture }) => capture.spoken);
  if (last === undefined || !settings.voiceReplies) return;
  const { capture, when } = last;
  const text =
    when === null
      ? copy.reply.noTitle
      : addedReply(when, capture.date, picks++, !(await remindersAllowed()));
  await ensureVoice(settings.voice);
  await sayAndWait(text);
}

// Распознавание не должно услышать прошлый ответ Джарвиса
onCaptureStart(hush);

// Кружок на виджете и запись с рабочего стола: модуль запускает JS без интерфейса, даже когда приложение
// закрыто. Всё уже в очередях модуля; здесь — запись в базу, напоминания и ответ голосом
AppRegistry.registerHeadlessTask(WIDGET_TASK, () => async () => {
  const started = Date.now();
  const db = openDatabaseSync(DB_NAME);
  try {
    migrate(db);
    const result = runWidgetActions(db, { today: today(), now: nowIso(), makeId });
    if (result === null) return;
    const settings = loadSettings(db);
    pushWidget(result.data, settings.theme);
    emitWidgetChanged();
    if (__DEV__) console.log(`[виджет] записано в базу за ${Date.now() - started} мс`);
    // Отметили дело со временем — его напоминание не придёт; записали новое — встанет.
    // Ошибка ответа не должна помешать напоминаниям
    await Promise.allSettled([syncReminders(result.data, settings), replyTo(result.captured, settings)]);
  } finally {
    db.closeSync();
  }
});
