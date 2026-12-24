package expo.modules.jarviswidget

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Виджеты «Сегодня» на рабочем столе: JS кладёт снимок дел и забирает отметки кружком. */
class JarvisWidgetModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "Нет контекста приложения" }.applicationContext

  override fun definition() = ModuleDefinition {
    Name("JarvisWidget")

    Function("setData") { json: String ->
      WidgetStore.setData(context, json)
      TodayWidgets.updateAll(context)
    }

    Function<String>("takeActions") {
      WidgetStore.takeActions(context)
    }
  }
}
