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
import android.os.SystemClock
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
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
 * После записи — окошко «✓ Записал»: «Изменить», «Убрать», ✕; рабочий стол под ним уже нажимается.
 */
internal class CaptureActivity : Activity(), SpeechSession.Listener {
  /** IDLE — ждём ответа про микрофон, DONE и REMOVED — окошко, CLOSED — уже уходим, всё решено. */
  private enum class State { IDLE, LISTENING, TYPING, SAVING, DONE, REMOVED, ERROR, CLOSED }

  private val main = Handler(Looper.getMainLooper())
  private val closeSoon = Runnable { close() }
  // Джарвис не ответил — запись в очереди и не пропадёт. Ответит позже — окошко дополнится
  private val savedAnyway = Runnable { showDone(said, null) }

  // Таяние окошка — по часам, а не цепочкой анимаций: при выключенных в телефоне анимациях
  // цепочка закончилась бы сразу и окошко не успели бы увидеть
  private val fadeCard = Runnable { card.animate().alpha(CARD_DIM).setDuration(CARD_FADE_MS).start() }
  private val hideCard = Runnable { card.animate().alpha(0f).setDuration(CARD_OUT_MS).start() }

  private var state = State.IDLE
  private var session: SpeechSession? = null
  private var askingAccess = false

  /** Последняя запись: фраза как сказано или напечатано и то, что ушло в очередь. */
  private var said = ""
  private var sent: JSONObject? = null

  /** «Изменить»: id записи, которую заменит новая. Не отправил — она остаётся. */
  private var replaces: String? = null
  private var cardShownAt = 0L

  private lateinit var colors: Colors
  private lateinit var texts: PanelTexts
  private lateinit var status: TextView
  private lateinit var text: TextView
  private lateinit var input: EditText
  private lateinit var panel: View
  private lateinit var cancel: View
  private lateinit var action: View
  private lateinit var actionFill: ImageView
  private lateinit var actionIcon: ImageView
  private lateinit var card: View
  private lateinit var cardHead: TextView
  private lateinit var cardTitle: TextView
  private lateinit var cardWhen: TextView
  private lateinit var cardEdit: TextView
  private lateinit var cardRemove: TextView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContentView(R.layout.jarvis_capture)
    colors = panelColors()
    texts = PanelTexts.load(this)
    status = findViewById(R.id.jc_status)
    text = findViewById(R.id.jc_text)
    input = findViewById(R.id.jc_input)
    cancel = findViewById(R.id.jc_cancel)
    action = findViewById(R.id.jc_action)
    actionFill = findViewById(R.id.jc_action_fill)
    actionIcon = findViewById(R.id.jc_action_icon)
    panel = findViewById(R.id.jc_panel)
    card = findViewById(R.id.jc_card)
    cardHead = findViewById(R.id.jc_card_head)
    cardTitle = findViewById(R.id.jc_card_title)
    cardWhen = findViewById(R.id.jc_card_when)
    cardEdit = findViewById(R.id.jc_card_edit)
    cardRemove = findViewById(R.id.jc_card_remove)
    paint()
    fitKeyboard()

    findViewById<View>(R.id.jc_root).setOnClickListener { tapOutside() }
    cancel.setOnClickListener { cancelAll() }
    action.setOnClickListener { tapAction() }
    input.setOnEditorActionListener { _, id, _ ->
      if (id == EditorInfo.IME_ACTION_SEND) send()
      id == EditorInfo.IME_ACTION_SEND
    }
    // Второй тап подряд уже не про эту кнопку: состояние сменилось
    cardEdit.setOnClickListener {
      if (state == State.DONE) editSent() else if (state == State.REMOVED) putBack()
    }
    cardRemove.setOnClickListener { if (state == State.DONE) removeSent() }
    findViewById<View>(R.id.jc_card_close).setOnClickListener { close() }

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
    // Прошлую запись больше не показываем: ответ о ней придёт уже в очередь
    CaptureLink.stopWaiting()
    replaces = null
    showPanel()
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
    show(status = texts.listening, words = "", icon = R.drawable.jarvis_widget_tick, label = texts.stop)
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
      State.ERROR -> close()
      // Случайный второй тап сразу после записи окошко не закрывает
      State.DONE, State.REMOVED -> if (SystemClock.uptimeMillis() - cardShownAt > CARD_TAP_MS) close()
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

  /** ✕ и «Назад»: ничего не записываем. */
  private fun cancelAll() {
    session?.abort()
    session = null
    if (state == State.TYPING) WidgetStore.setDraft(this, "")
    close()
  }

  // --- Кнопки окошка

  private fun editSent() {
    val last = sent ?: return
    CaptureLink.stopWaiting()
    replaces = last.getString("id")
    showPanel()
    showTyping(said, null)
  }

  /** В той же очереди, что и запись: убирается, даже если Джарвис её ещё не разобрал. */
  private fun removeSent() {
    val last = sent ?: return
    CaptureLink.stopWaiting()
    WidgetStore.addCapture(this, JSONObject().put("kind", "remove").put("id", last.getString("id")))
    HeadlessRunner.request(applicationContext)
    state = State.REMOVED
    showCard(head = texts.removed, title = null, whenText = null, clearMs = REMOVED_MS)
  }

  /** «Вернуть» — та же запись заново, с тем же днём и временем; голосом второй раз не отвечаем. */
  private fun putBack() {
    val last = sent ?: return
    save(JSONObject(last.toString()).put("spoken", false))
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

  /** Ушли с плашки, не нажав ✕: сказанное записываем, недопечатанное ждёт следующего «+». */
  override fun onStop() {
    super.onStop()
    if (isChangingConfigurations || (state == State.IDLE && askingAccess)) return
    main.removeCallbacksAndMessages(null)
    CaptureLink.stopWaiting()
    when (state) {
      State.LISTENING -> {
        val heard = session?.heard.orEmpty()
        if (heard.isNotBlank()) enqueue(capture(heard, spoken = true))
      }
      // Недоделанная правка — не черновик: прежняя запись цела
      State.TYPING -> if (replaces == null) WidgetStore.setDraft(this, input.text.toString())
      else -> Unit
    }
    session?.abort()
    session = null
    state = State.CLOSED
    if (!isFinishing) finish()
  }

  // --- Запись

  /** WidgetCapture в src/lib/widget.ts. */
  private fun capture(value: String, spoken: Boolean): JSONObject {
    val now = Date()
    return JSONObject()
      .put("id", UUID.randomUUID().toString())
      .put("text", value)
      .put("spoken", spoken)
      .put("date", SimpleDateFormat("yyyy-MM-dd", Locale.US).format(now))
      .put("time", SimpleDateFormat("HH:mm", Locale.US).format(now))
      .putOpt("replaces", replaces)
  }

  private fun enqueue(capture: JSONObject) {
    WidgetStore.addCapture(this, capture)
    HeadlessRunner.request(applicationContext)
  }

  private fun save(value: String, spoken: Boolean) {
    WidgetStore.setDraft(this, "")
    hideKeyboard()
    said = value
    save(capture(value, spoken))
  }

  private fun save(capture: JSONObject) {
    sent = capture
    state = State.SAVING
    val wait = HeadlessRunner.canRun(applicationContext)
    // «Вернуть» нажали в окошке — оно и остаётся на экране, пока Джарвис записывает
    if (panel.visibility == View.VISIBLE) {
      show(status = texts.saving, words = said, icon = null, label = null)
    } else {
      stopCard()
    }
    // Ждать начинаем до очереди: живой Джарвис может ответить сразу
    if (wait) CaptureLink.wait(capture.getString("id"), this)
    enqueue(capture)
    if (wait) main.postDelayed(savedAnyway, ANSWER_WAIT_MS) else showDone(said, null)
  }

  /** Ответ JS, см. CaptureResult в src/lib/widget.ts. Мог прийти, когда окошко уже на экране. */
  internal fun showResult(result: JSONObject) {
    val shown = state == State.SAVING || state == State.DONE
    if (result.optString("kind") == "added") {
      if (shown) showDone(result.optString("title"), result.optString("when"))
      return
    }
    // Названия нет, JS запись не сохранил: дать дописать, а если плашку закрыли — оставить черновиком
    when {
      shown -> {
        showPanel()
        showTyping(said, texts.noTitle)
      }
      // «Изменить» успели нажать раньше ответа: заменять нечего
      state == State.TYPING -> replaces = null
      state == State.CLOSED && replaces == null -> WidgetStore.setDraft(this, said)
    }
  }

  // --- Окошко «✓ Записал»

  private fun showDone(title: String, whenText: String?) {
    main.removeCallbacks(savedAnyway)
    state = State.DONE
    replaces = null
    showCard(head = "✓ ${texts.saved}", title = title, whenText = whenText, clearMs = CARD_CLEAR_MS)
  }

  private fun showCard(head: String, title: String?, whenText: String?, clearMs: Long) {
    val removed = state == State.REMOVED
    cardHead.text = head
    cardHead.setTextColor(if (removed) colors.text else colors.accent)
    cardTitle.text = title.orEmpty()
    cardTitle.visibility = if (title.isNullOrEmpty()) View.GONE else View.VISIBLE
    cardWhen.text = whenText.orEmpty()
    cardWhen.visibility = if (whenText.isNullOrEmpty()) View.GONE else View.VISIBLE
    cardEdit.text = if (removed) texts.back else texts.edit
    cardRemove.visibility = if (removed) View.GONE else View.VISIBLE
    fitWindow(small = true)
    cardShownAt = SystemClock.uptimeMillis()
    startCard(clearMs)
  }

  /** Чётко, потом медленно тает и резко исчезает. */
  private fun startCard(clearMs: Long) {
    stopCard()
    val clear = readingTime(clearMs)
    main.postDelayed(fadeCard, clear)
    main.postDelayed(hideCard, clear + CARD_FADE_MS)
    main.postDelayed(closeSoon, clear + CARD_FADE_MS + CARD_OUT_MS)
  }

  private fun stopCard() {
    main.removeCallbacks(fadeCard)
    main.removeCallbacks(hideCard)
    main.removeCallbacks(closeSoon)
    card.animate().cancel()
    card.alpha = 1f
  }

  // Коснулись окошка — снова чёткое, отсчёт сначала
  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      if (state == State.DONE) startCard(CARD_CLEAR_MS)
      if (state == State.REMOVED) startCard(REMOVED_MS)
    }
    return super.dispatchTouchEvent(event)
  }

  // Сюда доходит только касание мимо сжатого окна — если телефон не отдал его рабочему столу
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_UP) tapOutside()
    return true
  }

  /** В «Специальных возможностях» просят больше времени на чтение — даём. */
  private fun readingTime(ms: Long): Long {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return ms
    val manager = getSystemService(AccessibilityManager::class.java) ?: return ms
    val flags = AccessibilityManager.FLAG_CONTENT_TEXT or AccessibilityManager.FLAG_CONTENT_CONTROLS
    return manager.getRecommendedTimeoutMillis(ms.toInt(), flags).toLong()
  }

  // --- Вид

  /** Снова плашка во весь экран: слушать или печатать. */
  private fun showPanel() {
    main.removeCallbacks(savedAnyway)
    stopCard()
    fitWindow(small = false)
  }

  /**
   * small — окно сжато до окошка и не затемняет: рабочий стол вокруг нажимается сразу.
   * Иначе — во весь экран, тап мимо плашки наш.
   */
  private fun fitWindow(small: Boolean) {
    panel.visibility = if (small) View.GONE else View.VISIBLE
    card.visibility = if (small) View.VISIBLE else View.GONE
    val height = if (small) ViewGroup.LayoutParams.WRAP_CONTENT else ViewGroup.LayoutParams.MATCH_PARENT
    window.setGravity(Gravity.BOTTOM)
    window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, height)
    window.setDimAmount(if (small) 0f else DIM)
    if (small) {
      window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL)
    } else {
      window.clearFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL)
    }
  }

  private fun showError(message: String) {
    state = State.ERROR
    show(status = message, words = "", icon = R.drawable.jarvis_widget_mic, label = texts.mic)
    main.postDelayed(closeSoon, ERROR_MS)
  }

  private fun showTyping(value: String, message: String?) {
    main.removeCallbacks(savedAnyway)
    state = State.TYPING
    show(status = message, words = "", icon = R.drawable.jarvis_widget_send, label = texts.send)
    input.visibility = View.VISIBLE
    input.setText(value)
    input.setSelection(input.text.length)
    showKeyboard()
  }

  /** icon — что на кнопке справа; null — записываем, нажимать нечего. */
  private fun show(status: String?, words: String, icon: Int?, label: String?) {
    this.status.text = status.orEmpty()
    this.status.visibility = if (status == null) View.GONE else View.VISIBLE
    this.status.setTextColor(colors.secondary)
    showWords(words)
    input.visibility = View.GONE
    cancel.visibility = if (icon == null) View.INVISIBLE else View.VISIBLE
    action.visibility = if (icon == null) View.INVISIBLE else View.VISIBLE
    actionFill.animate().cancel()
    actionFill.scaleX = 1f
    actionFill.scaleY = 1f
    if (icon != null) actionIcon.setImageResource(icon)
    action.contentDescription = label
  }

  private fun showWords(value: String) {
    text.text = value
    text.visibility = if (value.isEmpty()) View.GONE else View.VISIBLE
  }

  private fun paint() {
    panel.backgroundTintList = ColorStateList.valueOf(colors.surface)
    card.backgroundTintList = ColorStateList.valueOf(colors.surface)
    text.setTextColor(colors.text)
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
    cancel.contentDescription = texts.cancel
    findViewById<ImageView>(R.id.jc_cancel_fill).setColorFilter(colors.danger)
    findViewById<ImageView>(R.id.jc_cancel_icon).setColorFilter(colors.mark)
    actionFill.setColorFilter(colors.accent)
    actionIcon.setColorFilter(colors.mark)
    cardTitle.setTextColor(colors.text)
    cardWhen.setTextColor(colors.secondary)
    cardEdit.setTextColor(colors.accent)
    cardRemove.text = texts.remove
    cardRemove.setTextColor(colors.text)
    findViewById<ImageView>(R.id.jc_card_close).apply {
      setColorFilter(colors.secondary)
      contentDescription = texts.close
    }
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
    private const val ERROR_MS = 4000L
    private const val DIM = 0.45f // как backgroundDimAmount в styles.xml

    // Таяние окошка — те же числа, что в src/components/added-card.tsx
    private const val CARD_CLEAR_MS = 3500L
    private const val CARD_FADE_MS = 2000L
    private const val CARD_OUT_MS = 150L
    private const val CARD_DIM = 0.35f
    private const val REMOVED_MS = 3000L
    private const val CARD_TAP_MS = 700L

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
