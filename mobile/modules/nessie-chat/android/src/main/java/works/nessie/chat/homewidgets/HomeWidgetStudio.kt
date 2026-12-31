package works.nessie.chat

import android.content.Context
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.TimeZone
import java.util.UUID

/**
 * A widget being made: what the person and the designer said, and the widget as it stands. Nothing is kept until
 * they save it.
 */
internal class HomeWidgetStudio(
    context: Context, private val session: PageSession, private val scope: CoroutineScope, record: HomeWidgetRecord?,
    starter: HomeWidgetDesign?,
) {
    data class Message(val isMine: Boolean, val words: String)

    /** The keys are the server's, and those of the words for them. */
    enum class Activity(val key: String) { Thinking("thinking"), Read("read"), Picture("picture"), Design("design") }

    private val context = context.applicationContext
    private val store = HomeWidgetStore(context)
    private var stream: Job? = null
    private var painting: HomeWidgetPainting? = null

    var record by mutableStateOf(record)
        private set
    var messages by mutableStateOf(emptyList<Message>())
        private set
    var input by mutableStateOf("")

    /** What the designer is doing now, or null when it is the person's turn. */
    var activity by mutableStateOf<Activity?>(null)
        private set
    var hasFailed by mutableStateOf(false)
        private set
    var isOutOfCredits by mutableStateOf(false)
        private set
    var design by mutableStateOf(record?.design ?: starter)
        private set

    /** The person's own values, once they were read. */
    var content by mutableStateOf<HomeWidgetContent?>(null)
        private set
    var picture by mutableStateOf<ImageBitmap?>(null)
        private set
    private var hasPicture = record?.picture != null

    /** Something differs from what is on the phone. An idea can be taken as it is. */
    var isChanged by mutableStateOf(record == null && starter != null)
        private set

    val isWorking get() = activity != null

    /** The picture and the values a kept widget or an idea shows for this person now. */
    suspend fun open() {
        val kept = record
        if (kept != null) {
            val (picture, content) = withContext(Dispatchers.IO) {
                HomeWidgetPress.picture(store.picture(kept), PICTURE_LENGTH) to store.content(kept)
            }
            if (painting == null) this.picture = picture
            this.content = this.content ?: content
        }
        val shown = design ?: return
        val read = values(session, shown) ?: return
        if (design === shown) content = read
    }

    fun send(language: String) {
        val words = input.trim().take(LONGEST_MESSAGE)
        if (words.isEmpty() || isWorking) return
        input = ""
        hasFailed = false
        isOutOfCredits = false
        messages = messages + Message(true, words)
        activity = Activity.Thinking
        val body = body(language)
        stream = scope.launch {
            try {
                session.events("$ROOT/design", body = body).collect { event ->
                    val data = withContext(Dispatchers.Default) { HomeWidgetJson.read(event.data) }
                    if (data != null) take(event.name, data)
                }
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (error: IOException) {
                refuse((error as? PageFailure)?.serverCode.orEmpty())
            }
            activity = null
        }
    }

    fun stop() {
        stream?.cancel()
        activity = null
    }

    suspend fun save(teamName: String) {
        val design = design ?: return
        record = HomeWidgetLibrary.save(context, session, design, record, painting, hasPicture, content, teamName)
        painting = null
        isChanged = false
    }

    private fun body(language: String): JSONObject {
        val said = JSONArray()
        messages.takeLast(MOST_MESSAGES).forEach {
            said.put(JSONObject().put("role", if (it.isMine) "user" else "assistant").put("content", it.words))
        }
        val body = JSONObject().put("messages", said).put("hasPicture", hasPicture).put("platform", "android")
            .put("timeZone", TimeZone.getDefault().id).put("language", language)
        design?.let { body.put("design", JSONObject(it.document)) }
        return body
    }

    private fun refuse(code: String) {
        hasFailed = true
        isOutOfCredits = code == "CREDITS_EXHAUSTED"
    }

    private suspend fun take(event: String, data: HomeWidgetJson) {
        when (event) {
            "text.delta" -> {
                val last = messages.lastOrNull()?.takeIf { !it.isMine }
                val before = if (last == null) messages else messages.dropLast(1)
                messages = before + Message(false, last?.words.orEmpty() + data["content"].text.orEmpty())
            }
            "activity" -> activity =
                Activity.entries.firstOrNull { it.key == data["kind"].text } ?: Activity.Thinking
            "picture" -> {
                val jpeg = Base64.decode(data["data"].text ?: return, Base64.DEFAULT)
                val drawn = withContext(Dispatchers.Default) { HomeWidgetPress.picture(jpeg, PICTURE_LENGTH) }
                painting = HomeWidgetPainting(UUID.randomUUID().toString(), jpeg)
                picture = drawn
                hasPicture = true
            }
            "widget" -> {
                val document = data["design"].document ?: return
                val next = withContext(Dispatchers.Default) { HomeWidgetDesign.read(document) } ?: return
                design = next
                content = HomeWidgetContent.read(data["content"])
                isChanged = true
                activity = Activity.Thinking
            }
            "error" -> refuse(data["code"].text.orEmpty())
        }
    }

    companion object {
        const val ROOT = "/api/v1/integrations/home-widgets"
        private const val LONGEST_MESSAGE = 8000
        private const val MOST_MESSAGES = 60

        /** Sharp in the largest preview. */
        const val PICTURE_LENGTH = 1024

        /** Null when they could not be read. A preview then keeps what it shows. */
        suspend fun values(session: PageSession, design: HomeWidgetDesign): HomeWidgetContent? {
            if (!design.readsData) return design.sample
            val body = JSONObject().put("timeZone", TimeZone.getDefault().id).put("data", design.sources)
            return try {
                HomeWidgetContent.read(HomeWidgetJson(session.post("$ROOT/preview", body)))
            } catch (_: IOException) {
                null
            }
        }
    }
}
