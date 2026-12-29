package works.nessie.chat

import android.content.Context
import android.os.Build
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.textclassifier.TextClassificationManager
import android.view.textclassifier.TextLanguage
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale

/** One voice for every reply: starting another stops the first. */
internal object T3Speaker {
    var speaking by mutableStateOf<String?>(null)
        private set
    private val scope: CoroutineScope = MainScope()
    private var voice: TextToSpeech? = null
    private var ready = CompletableDeferred<Boolean>()
    private var asking: Job? = null

    private fun start(context: Context): TextToSpeech = voice ?: TextToSpeech(context.applicationContext) { status ->
        ready.complete(status == TextToSpeech.SUCCESS)
    }.also {
        voice = it
        it.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) = Unit
            override fun onDone(id: String?) = finished(id)
            @Deprecated("Deprecated in Java") override fun onError(id: String?) = finished(id)
        })
    }

    private fun finished(id: String?) {
        scope.launch { if (speaking?.let(::tail) == id) speaking = null }
    }

    /** Which part of a reply is the last. An utterance carries it back. */
    private fun tail(text: String) = "end-" + text.hashCode()

    fun toggle(context: Context, text: String, fallback: Locale) {
        val same = speaking == text
        stop()
        if (same) return
        speaking = text
        val engine = start(context)
        asking = scope.launch {
            val words = withContext(Dispatchers.Default) {
                transcriptParts(text).filterNot { it.code }.joinToString("\n") { it.text }.trim()
            }
            val language = withContext(Dispatchers.Default) { language(context, words) } ?: fallback
            if (!ready.await() || words.isEmpty()) {
                speaking = null
                return@launch
            }
            engine.language = language
            // The engine takes a few thousand letters at a time.
            val pieces = words.chunked(TextToSpeech.getMaxSpeechInputLength() - 1)
            pieces.forEachIndexed { index, piece ->
                val id = if (index == pieces.lastIndex) tail(text) else "part-$index"
                engine.speak(piece, if (index == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, id)
            }
        }
    }

    fun stop() {
        asking?.cancel()
        voice?.stop()
        speaking = null
    }

    /** The phone's own guess at the language a reply is written in. */
    private fun language(context: Context, words: String): Locale? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val manager = context.getSystemService(TextClassificationManager::class.java) ?: return null
        val found = manager.textClassifier.detectLanguage(TextLanguage.Request.Builder(words.take(500)).build())
        return if (found.localeHypothesisCount == 0) null else found.getLocale(0).toLocale()
    }
}
