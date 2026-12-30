package expo.modules.jarviswidget

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

/**
 * Плашка записи поверх рабочего стола: 🎙 — слушает, «+» — поле. Без React: появляется сразу, а JS тем временем
 * запускается в фоне. Сама ничего не разбирает — кладёт текст в очередь, JS отвечает, куда легло дело.
 */
internal class CaptureActivity : Activity(), SpeechSession.Listener {
  /** IDLE — ждём ответа про микрофон, CLOSED — уже уходим, всё решено. */
  private enum class State { IDLE, LISTENING, TYPING, SAVING, DONE, ERROR, CLOSED }

  private val main = Handler(Looper.getMainLooper())
  private val closeSoon = Runnable { close() }
  private val savedAnyway = Runnable {
    // Джарвис не ответил — запись в очереди и не пропадёт
    CaptureLink.stopWaiting()
    showDone(shownText, null)
  }

  private var state = State.IDLE
  private var session: SpeechSession? = null
  private var askingAccess = false
  private var shownText = ""

  private lateinit var colors: Colors
  private lateinit var texts: PanelTexts
  private lateinit var status: TextView
  private lateinit var text: TextView
  private lateinit var note: TextView
  private lateinit var input: EditText
  private lateinit var cancel: TextView
  private lateinit var action: View
  private lateinit var actionFill: ImageView
  private lateinit var actionIcon: ImageView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContentView(R.layout.jarvis_capture)
    colors = panelColors()
    texts = PanelTexts.load(this)
    status = findViewById(R.id.jc_status)
    text = findViewById(R.id.jc_text)
    note = findViewById(R.id.jc_note)
    input = findViewById(R.id.jc_input)
    cancel = findViewById(R.id.jc_cancel)
    action = findViewById(R.id.jc_action)
    actionFill = findViewById(R.id.jc_action_fill)
    actionIcon = findViewById(R.id.jc_action_icon)
    paint()
    fitKeyboard()

    findViewById<View>(R.id.jc_root).setOnClickListener { tapOutside() }
    cancel.setOnClickListener { cancelAll() }
    action.setOnClickListener { tapAction() }
    input.setOnEditorActionListener { _, id, _ ->
      if (id == EditorInfo.IME_ACTION_SEND) send()
      id == EditorInfo.IME_ACTION_SEND
    }

    val panel = findViewById<View>(R.id.jc_panel)
    panel.translationY = 120 * resources.displayMetrics.density
    panel.alpha = 0f
    panel.animate().translationY(0f).alpha(1f).setDuration(180).start()

    // Пока человек говорит или печатает, Джарвис успевает запуститься
    HeadlessRunner.warm(applicationContext)
    begin(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (state == State.SAVING) return
    session?.abort()
    session = null
    begin(intent)
  }

  private fun begin(intent: Intent?) {
    main.removeCallbacks(closeSoon)
    if (intent?.getStringExtra(EXTRA_MODE) == MODE_TEXT) {
      showTyping(WidgetStore.draft(this), null)
    } else {
      startVoice()
    }
  }

  // --- Голос

  private fun startVoice() {
    state = State.IDLE
    main.removeCallbacks(closeSoon)
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      askingAccess = true
      requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQUEST_MIC)
      return
    }
    state = State.LISTENING
    show(status = texts.listening, words = "", mic = true, fill = colors.danger)
    CaptureLink.onStart?.invoke()
    session = SpeechSession(this, this).also { it.start() }
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode != REQUEST_MIC) return
    askingAccess = false
    if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
      startVoice()
      return
    }
    // Система больше не спрашивает — открываем настройки приложения, как в самом Джарвисе
    if (grantResults.isNotEmpty() && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
      val settings = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
      runCatching { startActivity(settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
    showError(texts.noAccess)
  }

  override fun onText(text: String) {
    if (state == State.LISTENING) showWords(text)
  }

  override fun onLevel(level: Float) {
    if (state != State.LISTENING) return
    val scale = 1f + 0.22f * level
    actionFill.animate().scaleX(scale).scaleY(scale).setDuration(90).start()
  }

  override fun onFinal(text: String) {
    session = null
    if (state == State.LISTENING) save(text, spoken = true)
  }

  override fun onError(error: SpeechError, heard: String) {
    session = null
    if (state != State.LISTENING) return
    val message = when (error) {
      SpeechError.NOT_HEARD -> texts.notHeard
      SpeechError.NO_ACCESS -> texts.noAccess
      SpeechError.OFFLINE -> texts.offline
      SpeechError.FAILED -> texts.failed
    }
    // Связь оборвалась посреди фразы — услышанное можно дописать руками
    if (heard.isNotBlank()) showTyping(heard, message) else showError(message)
  }

  // --- Нажатия

  private fun tapOutside() {
    when (state) {
      State.LISTENING -> session?.stop()
      State.TYPING -> if (input.text.isBlank()) cancelAll() // написанное мимо пальца не теряем
      State.DONE, State.ERROR -> close()
      else -> Unit
    }
  }

  private fun tapAction() {
    when (state) {
      State.LISTENING -> session?.stop()
      State.TYPING -> send()
      State.ERROR -> startVoice()
      else -> Unit
    }
  }

  private fun send() {
    if (state != State.TYPING) return
    val typed = input.text.toString().trim()
    if (typed.isNotEmpty()) save(typed, spoken = false)
  }

  /** «Отменить» и «Назад»: ничего не записываем. */
  private fun cancelAll() {
    session?.abort()
    session = null
    if (state == State.TYPING) WidgetStore.setDraft(this, "")
    close()
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    if (state == State.LISTENING || state == State.TYPING) cancelAll() else close()
  }

  private fun close() {
    main.removeCallbacks(closeSoon)
    // Записываем — плашка уходит, а запись доделает JS (см. onStop)
    if (state != State.SAVING) state = State.CLOSED
    finish()
    overridePendingTransition(0, android.R.anim.fade_out)
  }

  /** Ушли с плашки, не нажав «Отменить»: сказанное записываем, недопечатанное ждёт следующего «+». */
  override fun onStop() {
    super.onStop()
    if (isChangingConfigurations || (state == State.IDLE && askingAccess)) return
    main.removeCallbacksAndMessages(null)
    CaptureLink.stopWaiting()
    when (state) {
      State.LISTENING -> {
        val heard = session?.heard.orEmpty()
        if (heard.isNotBlank()) enqueue(heard, spoken = true)
      }
      State.TYPING -> WidgetStore.setDraft(this, input.text.toString())
      else -> Unit
    }
    session?.abort()
    session = null
    state = State.CLOSED
    if (!isFinishing) finish()
  }

  // --- Запись

  private fun enqueue(value: String, spoken: Boolean, wait: Boolean = false) {
    val id = UUID.randomUUID().toString()
    val now = Date()
    val capture = JSONObject()
      .put("id", id)
      .put("text", value)
      .put("spoken", spoken)
      .put("date", SimpleDateFormat("yyyy-MM-dd", Locale.US).format(now))
      .put("time", SimpleDateFormat("HH:mm", Locale.US).format(now))
    // Ждать начинаем до очереди: живой Джарвис может ответить сразу
    if (wait) CaptureLink.wait(id, this)
    WidgetStore.addCapture(this, capture)
    HeadlessRunner.request(applicationContext)
  }

  private fun save(value: String, spoken: Boolean) {
    WidgetStore.setDraft(this, "")
    hideKeyboard()
    state = State.SAVING
    shownText = value
    val wait = HeadlessRunner.canRun(applicationContext)
    show(status = texts.saving, words = value, mic = spoken, fill = colors.accent)
    cancel.visibility = View.INVISIBLE
    enqueue(value, spoken, wait)
    if (wait) main.postDelayed(savedAnyway, ANSWER_WAIT_MS) else showDone(value, null)
  }

  /** Ответ JS, см. CaptureResult в src/lib/widget.ts. */
  internal fun showResult(result: JSONObject) {
    if (result.optString("kind") == "added") {
      if (state == State.SAVING) showDone(result.optString("title"), result.optString("when"))
      return
    }
    // Названия нет, JS запись не сохранил: дать дописать, а если плашку закрыли — оставить черновиком
    if (state == State.SAVING) showTyping(shownText, texts.noTitle) else WidgetStore.setDraft(this, shownText)
  }

  // --- Вид

  private fun showDone(title: String, whenText: String?) {
    main.removeCallbacks(savedAnyway)
    state = State.DONE
    show(status = "✓ ${texts.saved}", words = title, mic = true, fill = colors.accent)
    status.setTextColor(colors.accent)
    cancel.visibility = View.INVISIBLE
    action.visibility = View.INVISIBLE
    if (!whenText.isNullOrEmpty()) {
      note.text = whenText
      note.visibility = View.VISIBLE
    }
    main.postDelayed(closeSoon, DONE_MS)
  }

  private fun showError(message: String) {
    state = State.ERROR
    show(status = message, words = "", mic = true, fill = colors.accent)
    main.postDelayed(closeSoon, ERROR_MS)
  }

  private fun showTyping(value: String, message: String?) {
    main.removeCallbacks(savedAnyway)
    state = State.TYPING
    show(status = message, words = "", mic = false, fill = colors.accent)
    input.visibility = View.VISIBLE
    input.setText(value)
    input.setSelection(input.text.length)
    showKeyboard()
  }

  private fun show(status: String?, words: String, mic: Boolean, fill: Int) {
    this.status.text = status.orEmpty()
    this.status.visibility = if (status == null) View.GONE else View.VISIBLE
    this.status.setTextColor(colors.secondary)
    showWords(words)
    note.visibility = View.GONE
    input.visibility = View.GONE
    cancel.visibility = View.VISIBLE
    action.visibility = View.VISIBLE
    actionFill.animate().cancel()
    actionFill.scaleX = 1f
    actionFill.scaleY = 1f
    actionFill.setColorFilter(fill)
    actionIcon.setImageResource(if (mic) R.drawable.jarvis_widget_mic else R.drawable.jarvis_widget_send)
    action.contentDescription = if (mic) texts.mic else texts.send
  }

  private fun showWords(value: String) {
    text.text = value
    text.visibility = if (value.isEmpty()) View.GONE else View.VISIBLE
  }

  private fun paint() {
    findViewById<View>(R.id.jc_panel).backgroundTintList = ColorStateList.valueOf(colors.surface)
    text.setTextColor(colors.text)
    note.setTextColor(colors.secondary)
    input.setTextColor(colors.text)
    input.setHintTextColor(colors.secondary)
    input.hint = texts.placeholder
    // Многострочное поле, но на клавиатуре — «Отправить», а не перенос строки
    input.imeOptions = EditorInfo.IME_ACTION_SEND
    input.setRawInputType(
      InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT,
    )
    input.setHorizontallyScrolling(false)
    input.maxLines = 5
    cancel.text = texts.cancel
    cancel.setTextColor(colors.text)
    actionIcon.setColorFilter(colors.mark)
  }

  private fun panelColors(): Colors {
    val snapshot = WidgetModel.load(this) ?: return Colors.fallback(this)
    val night =
      (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    return if (night) snapshot.dark else snapshot.light
  }

  // Плашка — над клавиатурой и системной полосой. До Android 11 это делает adjustResize
  private fun fitKeyboard() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    window.setDecorFitsSystemWindows(false)
    findViewById<View>(R.id.jc_root).setOnApplyWindowInsetsListener { view, insets ->
      val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      insets
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    // До фокуса окна система просьбу показать клавиатуру не слышит
    if (hasFocus && state == State.TYPING) showKeyboard()
  }

  private fun showKeyboard() {
    window.setSoftInputMode(
      WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE,
    )
    input.requestFocus()
    input.post { keyboard()?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT) }
  }

  private fun hideKeyboard() {
    keyboard()?.hideSoftInputFromWindow(input.windowToken, 0)
  }

  private fun keyboard() = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager

  companion object {
    private const val EXTRA_MODE = "mode"
    private const val MODE_VOICE = "voice"
    private const val MODE_TEXT = "text"
    private const val REQUEST_MIC = 1
    private const val ANSWER_WAIT_MS = 6000L
    private const val DONE_MS = 2200L
    private const val ERROR_MS = 4000L

    /** Кнопка виджета. data делает PendingIntent голоса и текста разными. */
    internal fun pending(context: Context, voice: Boolean): PendingIntent {
      val mode = if (voice) MODE_VOICE else MODE_TEXT
      val intent = Intent(context, CaptureActivity::class.java)
        .setData(Uri.parse("jarvis-widget://capture/$mode"))
        .putExtra(EXTRA_MODE, mode)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      return PendingIntent.getActivity(
        context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    }
  }
}
