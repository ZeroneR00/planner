package expo.modules.jarviswidget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Снимок дел от JS и очередь отметок кружком. Приложение, фоновая задача и приёмник —
 * в одном процессе, поэтому хватает @Synchronized.
 */
internal object WidgetStore {
  private const val PREFS = "jarvis_widget"
  private const val DATA = "data"
  private const val ACTIONS = "actions"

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
  fun addAction(context: Context, action: JSONObject) {
    val list = peekActions(context).put(action)
    prefs(context).edit().putString(ACTIONS, list.toString()).commit()
  }

  @Synchronized
  fun peekActions(context: Context): JSONArray =
    try {
      JSONArray(prefs(context).getString(ACTIONS, null) ?: "[]")
    } catch (e: JSONException) {
      JSONArray()
    }

  /** JSON-массив отметок; очередь очищается. */
  @Synchronized
  fun takeActions(context: Context): String {
    val list = peekActions(context)
    prefs(context).edit().remove(ACTIONS).commit()
    return list.toString()
  }
}
