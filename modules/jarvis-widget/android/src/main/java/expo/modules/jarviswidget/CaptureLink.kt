package expo.modules.jarviswidget

import android.os.Handler
import android.os.Looper
import org.json.JSONException
import org.json.JSONObject
import java.lang.ref.WeakReference

/** Связь плашки с JS: плашка ждёт, как поняли запись; JS узнаёт, что началась диктовка. */
internal object CaptureLink {
  private val main = Handler(Looper.getMainLooper())
  private var waitingId: String? = null
  private var panel: WeakReference<CaptureActivity>? = null

  /** Ставит модуль, пока жив JS. */
  @Volatile var onStart: (() -> Unit)? = null

  @Synchronized
  fun wait(id: String, activity: CaptureActivity) {
    waitingId = id
    panel = WeakReference(activity)
  }

  @Synchronized
  fun stopWaiting() {
    waitingId = null
    panel = null
  }

  /** Из JS. false — плашка уже не ждёт. */
  @Synchronized
  fun done(id: String, json: String): Boolean {
    val activity = panel?.get()
    if (waitingId != id || activity == null) return false
    val result = try {
      JSONObject(json)
    } catch (e: JSONException) {
      return false
    }
    waitingId = null
    panel = null
    main.post { activity.showResult(result) }
    return true
  }
}
