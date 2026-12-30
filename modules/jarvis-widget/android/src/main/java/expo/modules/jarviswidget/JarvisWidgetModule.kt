package expo.modules.jarviswidget

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Виджеты «Сегодня» на рабочем столе: JS кладёт снимок дел, забирает отметки кружком и записи с плашки. */
class JarvisWidgetModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "Нет контекста приложения" }.applicationContext

  private val tellStart: () -> Unit = {
    // JS мог уже остановиться — тогда и говорить некому
    runCatching { sendEvent("onCaptureStart", emptyMap<String, Any?>()) }
  }

  override fun definition() = ModuleDefinition {
    Name("JarvisWidget")

    Function("setData") { json: String ->
      WidgetStore.setData(context, json)
      TodayWidgets.updateAll(context)
    }

    Function<String>("takeActions") {
      WidgetStore.takeActions(context)
    }

    Function<String>("takeCaptures") {
      WidgetStore.takeCaptures(context)
    }

    Function("captureDone") { id: String, json: String ->
      CaptureLink.done(id, json)
    }

    Events("onCaptureStart")

    OnCreate {
      CaptureLink.onStart = tellStart
    }

    OnDestroy {
      // Новый экземпляр мог уже встать на место старого
      if (CaptureLink.onStart === tellStart) CaptureLink.onStart = null
    }
  }
}
