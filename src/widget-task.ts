import { openDatabaseSync } from 'expo-sqlite';
import { AppRegistry } from 'react-native';

import { syncReminders } from '@/hooks/use-reminders';
import { emitWidgetChanged, pushWidget, runWidgetActions } from '@/hooks/use-widget';
import { nowIso, today } from '@/lib/dates';
import { DB_NAME, loadSettings, migrate } from '@/lib/db';
import { makeId } from '@/lib/id';
import { WIDGET_TASK } from '@/lib/widget';

// Кружок на виджете: модуль запускает JS без интерфейса, даже когда приложение закрыто.
// Отметка уже в очереди модуля и видна на виджете; здесь — запись в базу и напоминания
AppRegistry.registerHeadlessTask(WIDGET_TASK, () => async () => {
  const started = Date.now();
  const db = openDatabaseSync(DB_NAME);
  try {
    migrate(db);
    const next = runWidgetActions(db, { today: today(), now: nowIso(), makeId });
    if (next === null) return;
    pushWidget(next, loadSettings(db).theme);
    emitWidgetChanged();
    // Отметили дело со временем — его напоминание не придёт
    await syncReminders(next);
    if (__DEV__) console.log(`[виджет] записано в базу за ${Date.now() - started} мс`);
  } finally {
    db.closeSync();
  }
});
