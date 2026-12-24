package expo.modules.jarviswidget

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/** Кружок на виджете, будильник на полночь, перевод часов. */
class WidgetActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      TOGGLE -> toggle(context, intent)
      // REFRESH, TIME_SET, TIMEZONE_CHANGED: день мог смениться — показать его дела
      else -> TodayWidgets.updateAll(context)
    }
  }

  private fun toggle(context: Context, intent: Intent) {
    val ref = intent.getStringExtra(EXTRA_REF) ?: return
    val date = intent.getStringExtra(EXTRA_DATE) ?: return
    val action = JSONObject()
      .put("ref", ref)
      .put("date", date)
      .put("done", intent.getBooleanExtra(EXTRA_DONE, true))
      .put("at", System.currentTimeMillis())
    WidgetStore.addAction(context, action)
    // Галочка видна сразу, до JS
    TodayWidgets.updateAll(context)
    // Не goAsync: пока приёмник не закончил, Android не отдаёт приложению следующие нажатия —
    // кружки «не нажимались», пока JS стартовал. Запись в базу — отдельной работой
    HeadlessRunner.request(context.applicationContext)
  }

  companion object {
    const val TOGGLE = "expo.modules.jarviswidget.TOGGLE"
    const val REFRESH = "expo.modules.jarviswidget.REFRESH"
    const val EXTRA_REF = "ref"
    const val EXTRA_DATE = "date"
    const val EXTRA_DONE = "done"
  }
}

/**
 * Разбор очереди отметок — работа JobScheduler: она держит процесс живым, пока JS пишет в базу,
 * и не задерживает следующие нажатия. С Android 8 фоновое приложение не может запустить
 * HeadlessJsTaskService, а работа может.
 */
class WidgetJobService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    HeadlessRunner.run(applicationContext) { jobFinished(params, false) }
    return true
  }

  // Система прервала — повторит позже; очередь отметок никуда не делась
  override fun onStopJob(params: JobParameters): Boolean = true
}

internal object WidgetJob {
  private const val TAG = "JarvisWidget"
  private const val ID = 0x4A57 // «JW»

  /** false — не вышло, пусть JS запустится прямо так. */
  fun schedule(context: Context): Boolean {
    val scheduler = context.getSystemService(JobScheduler::class.java) ?: return false
    val component = ComponentName(context, WidgetJobService::class.java)
    return try {
      // Срочная работа стартует сразу; кончилась квота срочных — обычная, как можно скорее
      val expedited = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        scheduler.schedule(JobInfo.Builder(ID, component).setExpedited(true).build()) == JobScheduler.RESULT_SUCCESS
      expedited ||
        scheduler.schedule(JobInfo.Builder(ID, component).setOverrideDeadline(0).build()) == JobScheduler.RESULT_SUCCESS
    } catch (e: Exception) {
      Log.w(TAG, "не поставил работу", e)
      false
    }
  }
}

/**
 * Запускает JS-задачу без интерфейса (src/widget-task.ts): поднимает ReactHost тем же кодом,
 * что у HeadlessJsTaskService. Не вышло — очередь разберёт приложение при открытии.
 * Всё — на главном потоке.
 */
internal object HeadlessRunner {
  private const val TAG = "JarvisWidget"
  private const val TASK = "JarvisWidgetActions" // WIDGET_TASK в src/lib/widget.ts
  private const val TASK_TIMEOUT_MS = 20_000L
  private const val GUARD_MS = 25_000L // работу в любом случае отпускаем
  private const val MAX_ROUNDS = 3 // JS не забирает очередь — не крутимся вечно

  private val main = Handler(Looper.getMainLooper())

  // JS сейчас разбирает очередь: новые отметки он подхватит следующим кругом
  private var busy = false

  /** Из приёмника, после новой отметки. */
  fun request(app: Context) {
    if (busy || !canRun(app)) return
    if (!WidgetJob.schedule(app)) run(app) {}
  }

  fun run(app: Context, done: () -> Unit) {
    if (busy || !canRun(app)) {
      done()
      return
    }
    busy = true
    round(app, 1, done)
  }

  /**
   * В «Джарвис Dev» закрытый Джарвис не будим: пусковая часть dev-client требует создать JS сама
   * («App react context shouldn't be created before») и роняет приложение при открытии.
   * Там очередь разберёт приложение, когда его откроют; уже запущенный JS — можно.
   */
  private fun canRun(app: Context): Boolean {
    val host = (app as? ReactApplication)?.reactHost ?: return false
    val debuggable = (app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    return !debuggable || host.currentReactContext != null
  }

  private fun round(app: Context, n: Int, done: () -> Unit) {
    val ended = AtomicBoolean(false)
    var guard: Runnable? = null
    val end: () -> Unit = {
      if (ended.compareAndSet(false, true)) {
        guard?.let { main.removeCallbacks(it) }
        // Пока JS работал, могли нажать ещё — разобрать и это
        if (n < MAX_ROUNDS && WidgetStore.peekActions(app).length() > 0) {
          round(app, n + 1, done)
        } else {
          busy = false
          done()
        }
      }
    }
    guard = Runnable { end() }.also { main.postDelayed(it, GUARD_MS) }
    try {
      val host = (app as? ReactApplication)?.reactHost ?: return end()
      val current = host.currentReactContext
      if (current != null) {
        start(current, end)
      } else {
        host.addReactInstanceEventListener(object : ReactInstanceEventListener {
          override fun onReactContextInitialized(context: ReactContext) {
            host.removeReactInstanceEventListener(this)
            start(context, end)
          }
        })
        host.start()
      }
    } catch (e: Exception) {
      Log.w(TAG, "не запустил JS", e)
      end()
    }
  }

  private fun start(context: ReactContext, finish: () -> Unit) {
    UiThreadUtil.runOnUiThread {
      try {
        val tasks = HeadlessJsTaskContext.getInstance(context)
        var taskId = -1
        tasks.addTaskEventListener(object : HeadlessJsTaskEventListener {
          override fun onHeadlessJsTaskStart(id: Int) = Unit

          override fun onHeadlessJsTaskFinish(id: Int) {
            if (id != taskId) return
            tasks.removeTaskEventListener(this)
            finish()
          }
        })
        // true — можно и при открытом приложении
        taskId = tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), TASK_TIMEOUT_MS, true))
      } catch (e: Exception) {
        Log.w(TAG, "не запустил задачу виджета", e)
        finish()
      }
    }
  }
}
