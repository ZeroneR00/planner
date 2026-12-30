package expo.modules.jarviswidget

import android.annotation.SuppressLint
import android.annotation.TargetApi
import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import java.io.IOException
import kotlin.concurrent.thread

internal enum class SpeechError { NOT_HEARD, NO_ACCESS, OFFLINE, FAILED }

/**
 * Диктовка на плашке. Правила те же, что в приложении (src/lib/voice.ts и use-voice.ts):
 * конец по тишине считаем сами, куски речи склеиваем, ошибка после «хватит» — просто конец записи.
 * Всё — на главном потоке.
 */
internal class SpeechSession(private val context: Context, private val listener: Listener) : RecognitionListener {
  interface Listener {
    fun onText(text: String)

    /** Громкость 0…1. */
    fun onLevel(level: Float)

    fun onFinal(text: String)

    /** heard — что успели услышать до ошибки. */
    fun onError(error: SpeechError, heard: String)
  }

  private val main = Handler(Looper.getMainLooper())
  private val stopOnSilence = Runnable { stop() }
  private val forceFinish = Runnable { finish() }

  private var recognizer: SpeechRecognizer? = null
  private var mic: MicPipe? = null
  private val segments = mutableListOf<String>()
  private var partial = ""
  private var shown = ""
  private var stopping = false
  private var active = false

  /** Сказанное целиком: готовые куски и тот, что ещё распознаётся. */
  val heard: String
    get() = (segments + partial).map { it.trim() }.filter { it.isNotEmpty() }.joinToString(" ")

  fun start() {
    active = true
    if (!SpeechRecognizer.isRecognitionAvailable(context)) {
      fail(SpeechError.FAILED)
      return
    }
    try {
      val intent = intent()
      recognizer = SpeechRecognizer.createSpeechRecognizer(context).also {
        it.setRecognitionListener(this)
        mic?.start()
        it.startListening(intent)
      }
      main.postDelayed(stopOnSilence, START_WAIT_MS)
    } catch (e: Exception) {
      Log.w(TAG, "не начал слушать", e)
      fail(SpeechError.FAILED)
    }
  }

  /** Закончить: сказанное придёт в onFinal. */
  fun stop() {
    if (!active || stopping) return
    stopping = true
    main.removeCallbacks(stopOnSilence)
    try {
      recognizer?.stopListening()
    } catch (e: Exception) {
      Log.w(TAG, "не остановил распознавание", e)
    }
    // Система может и не ответить — плашка не должна зависнуть
    main.postDelayed(forceFinish, STOP_WAIT_MS)
  }

  /** Прервать: больше ни одного события. */
  fun abort() = teardown()

  private fun intent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
    putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ru-RU")
    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      // Звук даём сами, кусками: система не обрывает запись на паузе и не пищит в начале
      val pipe = MicPipe().also { mic = it }
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe.source)
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, MicPipe.ENCODING)
      putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, MicPipe.RATE)
      putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
    } else {
      val long = 600_000
      putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, long)
      putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, long)
      putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, long)
    }
  }

  private fun take(results: Bundle?, ready: Boolean) {
    if (!active) return
    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
    if (ready) {
      if (text.isNotBlank()) {
        segments.add(text)
        partial = ""
      }
    } else if (text.isNotBlank()) {
      partial = text
    }
    val now = heard
    if (now == shown) return
    // Новые слова — тишина отсчитывается заново
    shown = now
    if (!stopping) {
      main.removeCallbacks(stopOnSilence)
      main.postDelayed(stopOnSilence, SILENCE_MS)
    }
    listener.onText(now)
  }

  private fun finish() {
    if (!active) return
    val text = heard
    teardown()
    if (text.isEmpty()) listener.onError(SpeechError.NOT_HEARD, "") else listener.onFinal(text)
  }

  private fun fail(error: SpeechError) {
    if (!active) return
    val text = heard
    teardown()
    listener.onError(error, text)
  }

  private fun teardown() {
    active = false
    main.removeCallbacks(stopOnSilence)
    main.removeCallbacks(forceFinish)
    val old = recognizer
    recognizer = null
    try {
      old?.cancel()
      old?.destroy()
    } catch (e: Exception) {
      // Android иногда бросает IllegalArgumentException при отключении службы — уже не важно
    }
    mic?.stop()
    mic = null
  }

  override fun onPartialResults(partialResults: Bundle?) = take(partialResults, ready = false)

  override fun onSegmentResults(segmentResults: Bundle) {
    take(segmentResults, ready = true)
    if (stopping) finish()
  }

  override fun onEndOfSegmentedSession() = finish()

  override fun onResults(results: Bundle?) {
    take(results, ready = true)
    finish()
  }

  override fun onError(error: Int) {
    if (!active) return
    val kind = when (error) {
      SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> SpeechError.NOT_HEARD
      SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> SpeechError.NO_ACCESS
      SpeechRecognizer.ERROR_NETWORK,
      SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
      SpeechRecognizer.ERROR_SERVER,
      SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
      -> SpeechError.OFFLINE
      else -> SpeechError.FAILED
    }
    if (stopping || kind == SpeechError.NOT_HEARD) finish() else fail(kind)
  }

  override fun onRmsChanged(rmsdB: Float) {
    // Громкость приходит от −2 до 10, как в micLevel
    if (active) listener.onLevel(((rmsdB + 2f) / 12f).coerceIn(0f, 1f))
  }

  override fun onReadyForSpeech(params: Bundle?) = Unit

  override fun onBeginningOfSpeech() = Unit

  override fun onBufferReceived(buffer: ByteArray?) = Unit

  override fun onEndOfSpeech() = Unit

  override fun onEvent(eventType: Int, params: Bundle?) = Unit

  private companion object {
    const val TAG = "JarvisWidget"
    const val START_WAIT_MS = 6000L // как в src/lib/voice.ts
    const val SILENCE_MS = 3000L
    const val STOP_WAIT_MS = 4000L
  }
}

/** Микрофон → труба, из которой читает распознавание. */
@TargetApi(Build.VERSION_CODES.TIRAMISU)
private class MicPipe {
  val source: ParcelFileDescriptor
  private val sink: ParcelFileDescriptor
  private var record: AudioRecord? = null

  @Volatile private var running = false

  init {
    val pipe = ParcelFileDescriptor.createPipe()
    source = pipe[0]
    sink = pipe[1]
  }

  // Разрешение проверила плашка
  @SuppressLint("MissingPermission")
  fun start() {
    val size = maxOf(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, ENCODING), 3200)
    val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, ENCODING, size)
    if (mic.state != AudioRecord.STATE_INITIALIZED) {
      mic.release()
      throw IllegalStateException("микрофон занят")
    }
    mic.startRecording()
    record = mic
    running = true
    thread(name = "jarvis-mic") {
      val data = ByteArray(size)
      try {
        ParcelFileDescriptor.AutoCloseOutputStream(sink).use { out ->
          while (running) {
            val read = mic.read(data, 0, data.size)
            if (read < 0) break
            if (read > 0) out.write(data, 0, read)
          }
        }
      } catch (e: IOException) {
        // Распознавание закончило раньше и закрыло трубу — так и должно быть
      } finally {
        mic.release()
      }
    }
  }

  fun stop() {
    val started = running
    running = false
    try {
      record?.stop() // отпускает ждущий read
    } catch (e: IllegalStateException) {
      // уже остановлен и отпущен потоком
    }
    record = null
    runCatching { source.close() }
    if (!started) runCatching { sink.close() }
  }

  companion object {
    const val RATE = 16_000
    const val ENCODING = AudioFormat.ENCODING_PCM_16BIT
  }
}
