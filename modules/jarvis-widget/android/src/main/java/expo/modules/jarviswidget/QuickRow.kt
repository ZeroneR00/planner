package expo.modules.jarviswidget

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import android.widget.RemoteViews

/**
 * Строка в шторке: «Сегодня 3 дела · ближайшее в 14:00», 🎙 и «+» — плашка записи, ✕ — спрятать до завтра.
 * Без звука и без названий дел: её видно на заблокированном экране. Рисует снимок от JS, сам JS не нужен.
 */
internal object QuickRow {
  private const val TAG = "JarvisWidget"
  private const val CHANNEL = "quick-add"
  private const val ID = 0x4A52 // «JR»

  /** true — строка на месте. Нет разрешения на уведомления — система её молча не покажет. */
  fun update(context: Context): Boolean {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    val snapshot = WidgetModel.load(context)
    val texts = snapshot?.row
    if (snapshot == null || texts == null) {
      // Выключили в «Настройках»: включат снова — показать сразу, даже если сегодня прятали
      WidgetStore.setRowHidden(context, null)
      manager.cancel(ID)
      return false
    }
    if (hiddenToday(context)) {
      manager.cancel(ID)
      return true // завтра вернётся — будильник нужен
    }
    return try {
      manager.notify(ID, build(context, manager, texts, text(context, snapshot, texts)))
      true
    } catch (e: Exception) {
      Log.w(TAG, "не показал строку в шторке", e)
      false
    }
  }

  /** ✕ или смахнули: до завтра не показываем. */
  fun hide(context: Context) {
    WidgetStore.setRowHidden(context, WidgetModel.today())
    TodayWidgets.updateAll(context)
  }

  /** Время ближайшего дела в минутах: в этот момент текст строки устареет. null — до полуночи ждать нечего. */
  fun nextMinutes(context: Context): Int? {
    val snapshot = WidgetModel.load(context) ?: return null
    if (snapshot.row == null || hiddenToday(context)) return null
    return today(context, snapshot)?.next(WidgetModel.nowMinutes())?.minutes
  }

  private fun hiddenToday(context: Context) = WidgetStore.rowHidden(context) == WidgetModel.today()

  private fun today(context: Context, snapshot: Snapshot): Day? =
    snapshot.day(WidgetModel.today(), WidgetStore.peekActions(context))

  private fun text(context: Context, snapshot: Snapshot, texts: RowTexts): String {
    // Снимок старше недели: приложение давно не открывали
    val day = today(context, snapshot) ?: return snapshot.texts.open
    val left = day.rows.count { !it.done }
    if (left == 0) return texts.empty
    val next = day.next(WidgetModel.nowMinutes())?.time
    return listOfNotNull(texts.count(left), next?.let { texts.next.replace("{t}", it) }).joinToString(" · ")
  }

  private fun build(context: Context, manager: NotificationManager, texts: RowTexts, text: String): Notification {
    val panel = PanelTexts.load(context)
    val hide = hideIntent(context)
    val views = RemoteViews(context.packageName, R.layout.jarvis_quick_row).apply {
      setTextViewText(R.id.jq_text, text)
      setOnClickPendingIntent(R.id.jq_mic, CaptureActivity.pending(context, voice = true))
      setContentDescription(R.id.jq_mic, panel.mic)
      setOnClickPendingIntent(R.id.jq_add, CaptureActivity.pending(context, voice = false))
      setContentDescription(R.id.jq_add, panel.add)
      setOnClickPendingIntent(R.id.jq_hide, hide)
      setContentDescription(R.id.jq_hide, texts.hide)
    }
    return builder(context, manager)
      .setSmallIcon(R.drawable.jarvis_widget_mic)
      .setContentTitle(text) // часы и браслеты показывают заголовок, а не макет
      .setCustomContentView(views)
      .setStyle(Notification.DecoratedCustomViewStyle())
      .setContentIntent(TodayWidgets.openApp(context))
      .setDeleteIntent(hide) // Android 14+ даёт смахнуть и постоянное уведомление
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setLocalOnly(true)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .build()
  }

  @Suppress("DEPRECATION") // без категорий — только до Android 8
  private fun builder(context: Context, manager: NotificationManager): Notification.Builder {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return Notification.Builder(context).setPriority(Notification.PRIORITY_LOW)
    }
    val name = context.getString(R.string.jarvis_quick_row_channel)
    val channel = NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_LOW).apply {
      setShowBadge(false)
      setSound(null, null)
      enableVibration(false)
    }
    manager.createNotificationChannel(channel) // уже есть — ничего не меняет
    return Notification.Builder(context, CHANNEL)
  }

  private fun hideIntent(context: Context): PendingIntent {
    val intent = Intent(context, WidgetActionReceiver::class.java).setAction(WidgetActionReceiver.HIDE_ROW)
    return PendingIntent.getBroadcast(
      context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }
}
