package expo.modules.jarviswidget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Снимок дел от JS, очереди отметок кружком и записей с плашки, спрятана ли строка в шторке. Приложение, фоновая задача, приёмник
 * и плашка — в одном процессе, поэтому хватает @Synchronized.
 */
internal object WidgetStore {
  private const val PREFS = "jarvis_widget"
  private const val DATA = "data"
  private const val ACTIONS = "actions"
  private const val CAPTURES = "captures"
  private const val DRAFT = "draft"
  private const val ROW_HIDDEN = "row_hidden"

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  @Synchronized
  fun setData(context: Context, json: String) {
    prefs(context).edit().putString(DATA, json).apply()
  }

  @Synchronized
  fun data(context: Context): String? = prefs(context).getString(DATA, null)

  // commit, а не apply: отметка не должна потеряться, если процесс сразу убьют
  @Synchronized
  fun addAction(context: Context, action: JSONObject) = add(context, ACTIONS, action)

  @Synchronized
  fun peekActions(context: Context): JSONArray = peek(context, ACTIONS)

  /** JSON-массив отметок; очередь очищается. */
  @Synchronized
  fun takeActions(context: Context): String = take(context, ACTIONS)

  /** Запись с плашки: WidgetCapture в src/lib/widget.ts. */
  @Synchronized
  fun addCapture(context: Context, capture: JSONObject) = add(context, CAPTURES, capture)

  @Synchronized
  fun takeCaptures(context: Context): String = take(context, CAPTURES)

  /** Есть ли что разобрать JS. */
  @Synchronized
  fun hasWork(context: Context): Boolean =
    peek(context, ACTIONS).length() > 0 || peek(context, CAPTURES).length() > 0

  /** Недопечатанное на плашке. */
  @Synchronized
  fun draft(context: Context): String = prefs(context).getString(DRAFT, null).orEmpty()

  @Synchronized
  fun setDraft(context: Context, text: String) {
    prefs(context).edit().putString(DRAFT, text).commit()
  }

  /** День, на который ✕ спрятал строку в шторке. */
  @Synchronized
  fun rowHidden(context: Context): String? = prefs(context).getString(ROW_HIDDEN, null)

  @Synchronized
  fun setRowHidden(context: Context, date: String?) {
    if (rowHidden(context) != date) prefs(context).edit().putString(ROW_HIDDEN, date).commit()
  }

  private fun add(context: Context, key: String, item: JSONObject) {
    prefs(context).edit().putString(key, peek(context, key).put(item).toString()).commit()
  }

  private fun peek(context: Context, key: String): JSONArray =
    try {
      JSONArray(prefs(context).getString(key, null) ?: "[]")
    } catch (e: JSONException) {
      JSONArray()
    }

  private fun take(context: Context, key: String): String {
    val list = peek(context, key)
    prefs(context).edit().remove(key).commit()
    return list.toString()
  }
}
