package expo.modules.jarviswidget

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.text.SimpleDateFormat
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

internal data class Row(val ref: String, val title: String, val time: String?, val repeat: Boolean, val done: Boolean) {
  /** «↻ 18:00», «↻», «18:00» или null. */
  val meta: String?
    get() = listOfNotNull(if (repeat) "↻" else null, time).joinToString(" ").ifEmpty { null }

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

internal data class Day(val date: String, val header: String, val rows: List<Row>)

internal class Snapshot(val light: Colors, val dark: Colors, val texts: Texts, private val days: List<Day>) {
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

  /** Сегодня по часам телефона, как today() в src/lib/dates.ts. */
  fun today(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

  private fun parse(o: JSONObject): Snapshot {
    val days = o.getJSONArray("days")
    return Snapshot(
      light = Colors.from(o.getJSONObject("light")),
      dark = Colors.from(o.getJSONObject("dark")),
      texts = Texts.from(o.getJSONObject("texts")),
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
