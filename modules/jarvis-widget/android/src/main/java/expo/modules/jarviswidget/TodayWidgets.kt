package expo.modules.jarviswidget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.SpannableString
import android.text.Spanned
import android.text.style.StrikethroughSpan
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import java.util.Calendar

internal enum class Kind { LIST, NUMBERED, NOW, CAPTURE }

/** Виджеты в списке телефона — один код, разный вид. */
abstract class TodayWidgetProvider internal constructor(private val kind: Kind) : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    for (id in ids) TodayWidgets.render(context, manager, id, kind)
    TodayWidgets.armNext(context)
  }

  // Растянули или сжали — пересчитать, сколько строк влезает
  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
    TodayWidgets.render(context, manager, id, kind)
  }
}

/** «Дела на сегодня»: кружки, сделанные зачёркнуты внизу, счётчик «1/4». */
class ListWidget : TodayWidgetProvider(Kind.LIST)

/** «Дела по номерам»: только несделанные, внизу «сделано N». */
class NumberedWidget : TodayWidgetProvider(Kind.NUMBERED)

/** «Сейчас»: первое дело крупно, остальные под ним. */
class NowWidget : TodayWidgetProvider(Kind.NOW)

/** «Записать»: только 🎙 и «+». */
class CaptureWidget : TodayWidgetProvider(Kind.CAPTURE)

/** Цвет по теме: на Android 12+ виджет сам переключается вместе с темой телефона. */
internal class Painter(context: Context, private val light: Colors, private val dark: Colors) {
  private val night =
    (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

  fun text(views: RemoteViews, id: Int, pick: (Colors) -> Int) = color(views, id, "setTextColor", pick)

  fun tint(views: RemoteViews, id: Int, pick: (Colors) -> Int) = color(views, id, "setColorFilter", pick)

  // Прозрачный фильтр не делает белую фигуру прозрачной — такую прячем
  fun clear(pick: (Colors) -> Int) = Color.alpha(pick(light)) == 0 && Color.alpha(pick(dark)) == 0

  private fun color(views: RemoteViews, id: Int, method: String, pick: (Colors) -> Int) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      views.setColorInt(id, method, pick(light), pick(dark))
    } else {
      views.setInt(id, method, pick(if (night) dark else light))
    }
  }
}

internal object TodayWidgets {
  private const val TAG = "JarvisWidget"

  // Высоты в dp — те же, что в res/layout
  private const val ROW = 40
  private const val MORE = 28
  private const val FOOTER = 22
  private const val LIST_CHROME = 12 + 10 + 28 // отступы и шапка
  private const val NOW_CHROME = 10 + 10 + 92 + 4 // отступы, блок «Сейчас» с текстом в две строки
  private const val TWO_BUTTONS = 100 // ниже «+» под 🎙 не помещается
  private const val DEFAULT_HEIGHT = 180 // лаунчер не сообщил размер

  private val PROVIDERS = listOf(
    ListWidget::class.java to Kind.LIST,
    NumberedWidget::class.java to Kind.NUMBERED,
    NowWidget::class.java to Kind.NOW,
    CaptureWidget::class.java to Kind.CAPTURE,
  )

  /** Перерисовать строку в шторке и все виджеты Джарвиса на рабочем столе. */
  fun updateAll(context: Context) {
    var any = QuickRow.update(context)
    // На телефоне без виджетов менеджера может и не быть — строка от него не зависит
    val manager = AppWidgetManager.getInstance(context)
    if (manager != null) {
      for ((provider, kind) in PROVIDERS) {
        for (id in manager.getAppWidgetIds(ComponentName(context, provider))) {
          render(context, manager, id, kind)
          any = true
        }
      }
    }
    if (any) armNext(context)
  }

  fun render(context: Context, manager: AppWidgetManager, id: Int, kind: Kind) {
    try {
      manager.updateAppWidget(id, build(context, manager, id, kind))
    } catch (e: Exception) {
      // Сбой одного виджета не должен ронять приложение или приёмник
      Log.w(TAG, "не нарисовал виджет $id", e)
    }
  }

  /**
   * Когда перерисовать: новый день — новые дела (00:00:02), а в шторке наступило время ближайшего дела —
   * показать следующее. Не будит телефон — сработает, когда его возьмут в руки.
   */
  fun armNext(context: Context) {
    val alarms = context.getSystemService(AlarmManager::class.java) ?: return
    val next = QuickRow.nextMinutes(context)
    val at = Calendar.getInstance().apply {
      if (next == null) add(Calendar.DAY_OF_YEAR, 1)
      set(Calendar.HOUR_OF_DAY, (next ?: 0) / 60)
      set(Calendar.MINUTE, (next ?: 0) % 60)
      set(Calendar.SECOND, 2)
      set(Calendar.MILLISECOND, 0)
    }
    val intent = Intent(context, WidgetActionReceiver::class.java).setAction(WidgetActionReceiver.REFRESH)
    val pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    alarms.set(AlarmManager.RTC, at.timeInMillis, pending)
  }

  private fun build(context: Context, manager: AppWidgetManager, id: Int, kind: Kind): RemoteViews {
    val snapshot = WidgetModel.load(context)
    val day = snapshot?.day(WidgetModel.today(), WidgetStore.peekActions(context))
    val open = openApp(context)
    val height = heightDp(manager.getAppWidgetOptions(id))
    if (kind == Kind.CAPTURE) {
      val fallback = Colors.fallback(context)
      return buttons(context, Painter(context, snapshot?.light ?: fallback, snapshot?.dark ?: fallback), height)
    }
    if (snapshot == null || day == null) {
      // Снимка нет или он старше недели: приложение давно не открывали
      val fallback = Colors.fallback(context)
      val paint = Painter(context, snapshot?.light ?: fallback, snapshot?.dark ?: fallback)
      return closed(context, paint, snapshot?.texts?.open ?: context.getString(R.string.jarvis_widget_open), open, height)
    }
    val paint = Painter(context, snapshot.light, snapshot.dark)
    val target = Target(context, paint, snapshot.texts, day, id, open)
    return when (kind) {
      Kind.LIST -> list(target, height, numbered = false)
      Kind.NUMBERED -> list(target, height, numbered = true)
      Kind.NOW, Kind.CAPTURE -> now(target, height)
    }
  }

  /** Всё, что нужно строкам одного виджета. */
  private class Target(
    val context: Context,
    val paint: Painter,
    val texts: Texts,
    val day: Day,
    val widgetId: Int,
    val open: PendingIntent?,
  )

  // В портретной ориентации высота виджета — MAX_HEIGHT
  private fun heightDp(options: Bundle?): Int =
    options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)?.takeIf { it > 0 } ?: DEFAULT_HEIGHT

  /** Сколько строк показать в space dp; не влезли все — место под «ещё N». Хотя бы одну. */
  private fun fit(count: Int, space: Int): Int =
    if (count * ROW <= space) count else maxOf(1, (space - MORE) / ROW).coerceAtMost(count)

  private fun frame(views: RemoteViews, paint: Painter, open: PendingIntent?) {
    paint.tint(views, R.id.jw_bg, Colors::bg)
    views.setOnClickPendingIntent(R.id.jw_root, open)
  }

  /** 🎙 и под ним «+»: открывают плашку записи, а не приложение. */
  private fun capture(context: Context, views: RemoteViews, paint: Painter, height: Int) {
    val texts = PanelTexts.load(context)
    paint.tint(views, R.id.jw_mic_fill, Colors::accent)
    paint.tint(views, R.id.jw_mic_icon, Colors::mark)
    views.setOnClickPendingIntent(R.id.jw_mic, CaptureActivity.pending(context, voice = true))
    views.setContentDescription(R.id.jw_mic, texts.mic)
    paint.tint(views, R.id.jw_add_ring, Colors::ring)
    paint.tint(views, R.id.jw_add_icon, Colors::text)
    views.setOnClickPendingIntent(R.id.jw_add, CaptureActivity.pending(context, voice = false))
    views.setContentDescription(R.id.jw_add, texts.add)
    views.setViewVisibility(R.id.jw_add, if (height < TWO_BUTTONS) View.GONE else View.VISIBLE)
  }

  private fun buttons(context: Context, paint: Painter, height: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.jarvis_widget_buttons)
    paint.tint(views, R.id.jw_bg, Colors::bg)
    capture(context, views, paint, height)
    return views
  }

  private fun closed(context: Context, paint: Painter, text: String, open: PendingIntent?, height: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.jarvis_widget_list)
    frame(views, paint, open)
    capture(context, views, paint, height)
    views.setViewVisibility(R.id.jw_header, View.GONE)
    views.setTextViewText(R.id.jw_empty, text)
    paint.text(views, R.id.jw_empty, Colors::text)
    return views
  }

  private fun list(t: Target, height: Int, numbered: Boolean): RemoteViews {
    val views = RemoteViews(t.context.packageName, R.layout.jarvis_widget_list)
    frame(views, t.paint, t.open)
    capture(t.context, views, t.paint, height)
    val done = t.day.rows.count { it.done }
    val rows = if (numbered) t.day.rows.filterNot { it.done } else t.day.rows

    views.setTextViewText(R.id.jw_title, "${t.texts.title} · ${t.day.header}")
    t.paint.text(views, R.id.jw_title, Colors::text)
    if (!numbered && t.day.rows.isNotEmpty()) {
      views.setTextViewText(R.id.jw_count, "$done/${t.day.rows.size}")
      views.setViewVisibility(R.id.jw_count, View.VISIBLE)
      t.paint.text(views, R.id.jw_count, Colors::secondary)
    }
    val footer = numbered && done > 0
    if (footer) {
      views.setTextViewText(R.id.jw_footer, t.texts.doneCount.replace("{n}", done.toString()))
      views.setViewVisibility(R.id.jw_footer, View.VISIBLE)
      t.paint.text(views, R.id.jw_footer, Colors::secondary)
    }
    if (rows.isEmpty()) {
      views.setTextViewText(R.id.jw_empty, t.texts.empty)
      t.paint.text(views, R.id.jw_empty, Colors::secondary)
    } else {
      views.setViewVisibility(R.id.jw_empty, View.GONE)
    }

    views.removeAllViews(R.id.jw_rows)
    val shown = fit(rows.size, height - LIST_CHROME - if (footer) FOOTER else 0)
    rows.take(shown).forEachIndexed { i, row ->
      views.addView(R.id.jw_rows, rowViews(t, row, slot = "r$i", number = if (numbered) i + 1 else null))
    }
    if (shown < rows.size) views.addView(R.id.jw_rows, moreViews(t, rows.size - shown))
    return views
  }

  private fun now(t: Target, height: Int): RemoteViews {
    val views = RemoteViews(t.context.packageName, R.layout.jarvis_widget_now)
    frame(views, t.paint, t.open)
    capture(t.context, views, t.paint, height)
    t.paint.tint(views, R.id.jw_now_bg, Colors::now)
    views.setOnClickPendingIntent(R.id.jw_now_open, t.open)
    val first = t.day.rows.firstOrNull { !it.done }
    if (first == null) {
      views.setTextViewText(R.id.jw_now_eyebrow, t.day.header)
      views.setTextViewText(R.id.jw_now_title, t.texts.empty)
    } else {
      views.setTextViewText(R.id.jw_now_eyebrow, listOfNotNull("• ${t.texts.now}", first.meta).joinToString(" · "))
      views.setTextViewText(R.id.jw_now_title, first.title)
      views.setViewVisibility(R.id.jw_now_check, View.VISIBLE)
      t.paint.tint(views, R.id.jw_now_ring, Colors::nowDone)
      views.setOnClickPendingIntent(R.id.jw_now_check, toggle(t, first, "now"))
      views.setContentDescription(R.id.jw_now_check, "${t.texts.toggle}: ${first.title}")
    }
    t.paint.text(views, R.id.jw_now_eyebrow, Colors::nowEyebrow)
    t.paint.text(views, R.id.jw_now_title, Colors::nowText)

    val rest = t.day.rows.filter { it !== first }
    views.removeAllViews(R.id.jw_rows)
    val shown = fit(rest.size, height - NOW_CHROME)
    rest.take(shown).forEachIndexed { i, row ->
      views.addView(R.id.jw_rows, rowViews(t, row, slot = "r$i", number = null))
    }
    if (shown < rest.size) views.addView(R.id.jw_rows, moreViews(t, rest.size - shown))
    return views
  }

  private fun rowViews(t: Target, row: Row, slot: String, number: Int?): RemoteViews {
    val views = RemoteViews(t.context.packageName, R.layout.jarvis_widget_row)
    val paint = t.paint
    if (row.done && number == null) {
      // Отмеченный: залитый кружок с галочкой
      views.setViewVisibility(R.id.jw_check_fill, View.VISIBLE)
      paint.tint(views, R.id.jw_check_fill, Colors::accent)
      views.setViewVisibility(R.id.jw_check_ring, View.GONE)
      views.setViewVisibility(R.id.jw_check_mark, View.VISIBLE)
      paint.tint(views, R.id.jw_check_mark, Colors::mark)
    } else {
      if (!paint.clear(Colors::ringFill)) {
        views.setViewVisibility(R.id.jw_check_fill, View.VISIBLE)
        paint.tint(views, R.id.jw_check_fill, Colors::ringFill)
      }
      paint.tint(views, R.id.jw_check_ring, Colors::ring)
    }
    if (number != null) {
      views.setTextViewText(R.id.jw_number, number.toString())
      views.setViewVisibility(R.id.jw_number, View.VISIBLE)
      paint.text(views, R.id.jw_number, Colors::text)
    }
    views.setOnClickPendingIntent(R.id.jw_check, toggle(t, row, slot))
    views.setContentDescription(R.id.jw_check, "${t.texts.toggle}: ${row.title}")

    views.setTextViewText(R.id.jw_row_title, if (row.done) struck(row.title) else row.title)
    paint.text(views, R.id.jw_row_title, if (row.done) Colors::done else Colors::text)
    val meta = row.meta
    if (meta != null) {
      views.setTextViewText(R.id.jw_row_meta, meta)
      views.setViewVisibility(R.id.jw_row_meta, View.VISIBLE)
      paint.text(views, R.id.jw_row_meta, Colors::secondary)
    }
    views.setOnClickPendingIntent(R.id.jw_row_open, t.open)
    return views
  }

  private fun moreViews(t: Target, count: Int): RemoteViews {
    val views = RemoteViews(t.context.packageName, R.layout.jarvis_widget_more)
    views.setTextViewText(R.id.jw_more, t.texts.more.replace("{n}", count.toString()))
    t.paint.text(views, R.id.jw_more, Colors::secondary)
    views.setOnClickPendingIntent(R.id.jw_more, t.open)
    return views
  }

  // setPaintFlags в RemoteViews нельзя — зачёркивание через span
  private fun struck(text: String): CharSequence =
    SpannableString(text).apply { setSpan(StrikethroughSpan(), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }

  /** Кружок: отметка с желаемым состоянием. data делает PendingIntent каждой строки отдельным. */
  private fun toggle(t: Target, row: Row, slot: String): PendingIntent {
    val intent = Intent(t.context, WidgetActionReceiver::class.java)
      .setAction(WidgetActionReceiver.TOGGLE)
      .setData(Uri.parse("jarvis-widget://toggle/${t.widgetId}/$slot"))
      .putExtra(WidgetActionReceiver.EXTRA_REF, row.ref)
      .putExtra(WidgetActionReceiver.EXTRA_DATE, t.day.date)
      .putExtra(WidgetActionReceiver.EXTRA_DONE, !row.done)
    return PendingIntent.getBroadcast(t.context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  // Пакет свой у «Джарвиса» и «Джарвис Dev» — берём из контекста
  fun openApp(context: Context): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}
