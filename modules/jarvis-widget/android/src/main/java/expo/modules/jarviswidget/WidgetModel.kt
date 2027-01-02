package expo.modules.jarviswidget

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

// Снимок от JS (src/lib/widget.ts, WidgetData): цвета, тексты, дела на неделю вперёд

internal data class Colors(
  val bg: Int,
  val text: Int,
  val secondary: Int,
  val done: Int,
  val accent: Int,
  val mark: Int,
  val ring: Int,
  val ringFill: Int,
  val now: Int,
  val nowText: Int,
  val nowSecondary: Int,
  val nowEyebrow: Int,
  val nowDone: Int,
  val surface: Int,
  val danger: Int,
) {
  companion object {
    fun from(o: JSONObject) = Colors(
      bg = o.getInt("bg"),
      text = o.getInt("text"),
      secondary = o.getInt("secondary"),
      done = o.getInt("done"),
      accent = o.getInt("accent"),
      mark = o.getInt("mark"),
      ring = o.getInt("ring"),
      ringFill = o.getInt("ringFill"),
      now = o.getInt("now"),
      nowText = o.getInt("nowText"),
      nowSecondary = o.getInt("nowSecondary"),
      nowEyebrow = o.getInt("nowEyebrow"),
      nowDone = o.getInt("nowDone"),
      // Снимок от версии до 1.3 их не знает — из-за этого виджеты не должны опустеть
      surface = o.optInt("surface", o.getInt("now")),
      danger = o.optInt("danger", 0xFFF87171.toInt()),
    )

    /** «Ночь» из res/values/colors.xml — пока снимка нет. */
    fun fallback(context: Context) = Colors(
      bg = context.getColor(R.color.jarvis_widget_bg),
      text = context.getColor(R.color.jarvis_widget_text),
      secondary = context.getColor(R.color.jarvis_widget_secondary),
      done = context.getColor(R.color.jarvis_widget_done),
      accent = context.getColor(R.color.jarvis_widget_accent),
      mark = context.getColor(R.color.jarvis_widget_mark),
      ring = context.getColor(R.color.jarvis_widget_ring),
      ringFill = context.getColor(R.color.jarvis_widget_ring_fill),
      now = context.getColor(R.color.jarvis_widget_now),
      nowText = context.getColor(R.color.jarvis_widget_now_text),
      nowSecondary = context.getColor(R.color.jarvis_widget_now_secondary),
      nowEyebrow = context.getColor(R.color.jarvis_widget_now_eyebrow),
      nowDone = context.getColor(R.color.jarvis_widget_now_done),
      surface = context.getColor(R.color.jarvis_widget_now),
      danger = context.getColor(R.color.jarvis_widget_danger),
    )
  }
}

/** {n} подставляем здесь. */
internal data class Texts(
  val title: String,
  val now: String,
  val empty: String,
  val more: String,
  val doneCount: String,
  val open: String,
  val toggle: String,
) {
  companion object {
    fun from(o: JSONObject) = Texts(
      title = o.getString("title"),
      now = o.getString("now"),
      empty = o.getString("empty"),
      more = o.getString("more"),
      doneCount = o.getString("doneCount"),
      open = o.getString("open"),
      toggle = o.getString("toggle"),
    )
  }
}

/** Тексты плашки записи и её кнопок: из снимка, а пока его нет (или он от старой версии) — из strings.xml. */
internal class PanelTexts private constructor(private val json: JSONObject?, private val context: Context) {
  val mic = pick("mic", R.string.jarvis_capture_mic)
  val add = pick("add", R.string.jarvis_capture_add)
  val listening = pick("listening", R.string.jarvis_capture_listening)
  val stop = pick("stop", R.string.jarvis_capture_stop)
  val cancel = pick("cancel", R.string.jarvis_capture_cancel)
  val send = pick("send", R.string.jarvis_capture_send)
  val placeholder = pick("placeholder", R.string.jarvis_capture_placeholder)
  val saving = pick("saving", R.string.jarvis_capture_saving)
  val saved = pick("saved", R.string.jarvis_capture_saved)
  val noTitle = pick("noTitle", R.string.jarvis_capture_no_title)
  val notHeard = pick("notHeard", R.string.jarvis_capture_not_heard)
  val noAccess = pick("noAccess", R.string.jarvis_capture_no_access)
  val offline = pick("offline", R.string.jarvis_capture_offline)
  val failed = pick("failed", R.string.jarvis_capture_failed)
  val edit = pick("edit", R.string.jarvis_capture_edit)
  val remove = pick("remove", R.string.jarvis_capture_remove)
  val removed = pick("removed", R.string.jarvis_capture_removed)
  val back = pick("back", R.string.jarvis_capture_back)
  val close = pick("close", R.string.jarvis_capture_close)

  private fun pick(key: String, fallback: Int): String =
    json?.optString(key).orEmpty().ifEmpty { context.getString(fallback) }

  companion object {
    fun load(context: Context): PanelTexts {
      val texts = try {
        WidgetStore.data(context)?.let { JSONObject(it).optJSONObject("texts") }
      } catch (e: JSONException) {
        null
      }
      return PanelTexts(texts, context)
    }
  }
}

/** Тексты строки в шторке: {n} — сколько дел, {t} — время. */
internal data class RowTexts(
  val one: String,
  val few: String,
  val many: String,
  val next: String,
  val empty: String,
  val hide: String,
) {
  /** «Сегодня 3 дела»; 11–14 — всегда many, как plural в src/lib/copy.ts. */
  fun count(n: Int): String {
    val form = when {
      n % 100 in 11..14 -> many
      n % 10 == 1 -> one
      n % 10 in 2..4 -> few
      else -> many
    }
    return form.replace("{n}", n.toString())
  }

  companion object {
    fun from(o: JSONObject) = RowTexts(
      one = o.getString("rowOne"),
      few = o.getString("rowFew"),
      many = o.getString("rowMany"),
      next = o.getString("rowNext"),
      empty = o.getString("rowEmpty"),
      hide = o.getString("rowHide"),
    )
  }
}

internal data class Row(val ref: String, val title: String, val time: String?, val repeat: Boolean, val done: Boolean) {
  /** «↻ 18:00», «↻», «18:00» или null. */
  val meta: String?
    get() = listOfNotNull(if (repeat) "↻" else null, time).joinToString(" ").ifEmpty { null }

  /** Минуты от начала дня; null — без времени. */
  val minutes: Int?
    get() {
      val (hour, minute) = time?.split(":")?.takeIf { it.size == 2 } ?: return null
      return (hour.toIntOrNull() ?: return null) * 60 + (minute.toIntOrNull() ?: return null)
    }

  companion object {
    fun from(o: JSONObject) = Row(
      ref = o.getString("ref"),
      title = o.getString("title"),
      time = if (o.isNull("time")) null else o.getString("time"),
      repeat = o.getBoolean("repeat"),
      done = o.getBoolean("done"),
    )
  }
}

internal data class Day(val date: String, val header: String, val rows: List<Row>) {
  /** Ближайшее несделанное дело, время которого ещё не наступило. */
  fun next(nowMinutes: Int): Row? =
    rows.filter { row -> !row.done && row.minutes.let { it != null && it > nowMinutes } }.minByOrNull { it.minutes ?: 0 }
}

internal class Snapshot(
  val light: Colors,
  val dark: Colors,
  val texts: Texts,
  /** Строка в шторке; null — выключена в «Настройках» или снимок от версии до 1.4. */
  val row: RowTexts?,
  private val days: List<Day>,
) {
  /**
   * День date с отметками из очереди поверх: JS их ещё не записал, а галочка уже должна быть видна
   * и не «мигать» обратно при новом снимке. null — такого дня в снимке нет.
   * Строки не переставляем: галочка встаёт там, куда нажали; вниз дело уедет с новым снимком от JS.
   */
  fun day(date: String, actions: JSONArray): Day? {
    val day = days.firstOrNull { it.date == date } ?: return null
    val wanted = HashMap<String, Boolean>()
    for (i in 0 until actions.length()) {
      val action = actions.optJSONObject(i) ?: continue
      if (action.optString("date") == date) wanted[action.optString("ref")] = action.optBoolean("done")
    }
    if (wanted.isEmpty()) return day
    return day.copy(rows = day.rows.map { row -> wanted[row.ref]?.let { row.copy(done = it) } ?: row })
  }
}

internal object WidgetModel {
  private const val TAG = "JarvisWidget"

  fun load(context: Context): Snapshot? {
    val json = WidgetStore.data(context) ?: return null
    return try {
      parse(JSONObject(json))
    } catch (e: JSONException) {
      Log.w(TAG, "битый снимок", e)
      null
    }
  }

  /** Сейчас в минутах от начала дня. */
  fun nowMinutes(): Int = Calendar.getInstance().let { it.get(Calendar.HOUR_OF_DAY) * 60 + it.get(Calendar.MINUTE) }

  /** Сегодня по часам телефона, как today() в src/lib/dates.ts. */
  fun today(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

  private fun parse(o: JSONObject): Snapshot {
    val days = o.getJSONArray("days")
    return Snapshot(
      light = Colors.from(o.getJSONObject("light")),
      dark = Colors.from(o.getJSONObject("dark")),
      texts = Texts.from(o.getJSONObject("texts")),
      row = if (o.optBoolean("quickRow", false)) RowTexts.from(o.getJSONObject("texts")) else null,
      days = (0 until days.length()).map { i ->
        val day = days.getJSONObject(i)
        val rows = day.getJSONArray("rows")
        Day(
          date = day.getString("date"),
          header = day.getString("header"),
          rows = (0 until rows.length()).map { j -> Row.from(rows.getJSONObject(j)) },
        )
      },
    )
  }
}
