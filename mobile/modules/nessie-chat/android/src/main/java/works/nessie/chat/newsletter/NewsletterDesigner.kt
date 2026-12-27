package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal data class NewsletterDraft(val document: JSONObject, val subject: String, val intro: String) {
    fun payload() = clientMarketingBody("document" to document, "subject" to subject, "previewText" to intro)
    fun applying(data: JSONObject) = NewsletterDraft(data.getJSONObject("document"),
        data.optString("subject", subject), data.optString("previewText", intro))
}

/** Process edits in order and report rejected operations with the next request. */
@Composable
internal fun NewsletterDesigner(
    session: PageSession, draft: NewsletterDraft, pictures: List<JSONObject>, enabled: Boolean,
    apply: (NewsletterDraft) -> Unit,
): Boolean {
    val scope = rememberCoroutineScope()
    var job by remember { mutableStateOf<Job?>(null) }
    var expanded by remember { mutableStateOf(false) }
    var input by remember { mutableStateOf("") }
    var messages by remember { mutableStateOf(emptyList<Pair<String, String>>()) }
    var refused by remember { mutableStateOf(emptyList<String>()) }
    var error by remember { mutableStateOf("") }
    fun label(key: String) = newsletterCopy(session, key)
    fun start() {
        if (job != null || !enabled || input.isBlank()) return
        messages = (messages + ("user" to input.trim())).takeLast(200)
        input = ""
        error = ""
        job = scope.launch {
            try {
                var current = draft
                val body = current.payload().put("language", label("native.languageCode"))
                    .put("messages", JSONArray(messages.map { clientMarketingBody("role" to it.first, "content" to it.second) }))
                    .put("pictures", JSONArray(pictures.take(200).map {
                        clientMarketingBody("id" to it.id, "name" to it.clientMarketingLabel().take(300))
                    })).put("notApplied", JSONArray(refused.takeLast(20)))
                var started = false
                session.events("$newsletterApi/designer/chat", body = body).collect { event ->
                    if (!started) {
                        refused = emptyList()
                        started = true
                    }
                    when (event.name) {
                        "text.delta" -> {
                            val delta = JSONObject(event.data).text("content")
                            val answer = messages.lastOrNull()?.takeIf { it.first == "assistant" }
                            messages = if (answer == null) messages + ("assistant" to delta)
                                else messages.dropLast(1) + ("assistant" to answer.second + delta)
                        }
                        "error" -> {
                            val budget = JSONObject(event.data).text("code") in setOf("BUDGET_EXCEEDED", "CREDITS_EXHAUSTED")
                            error = label(if (budget) "builder.designer.budgetExceeded" else "builder.designer.failed")
                        }
                        "tool_call.done" -> {
                            val result = session.render("designerChange", current.payload(), JSONObject(event.data).get("args")) as JSONObject
                            if (result.optBoolean("ok")) {
                                current = current.applying(result.getJSONObject("state"))
                                apply(current)
                            } else {
                                error = result.text("reason").take(500)
                                refused = (refused + error).takeLast(20)
                            }
                        }
                    }
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { error = label("builder.designer.failed") }
            finally { job = null }
        }
    }
    PageButton(label("builder.designer.name"), job == null) { expanded = !expanded }
    if (expanded) {
        for ((role, text) in messages) {
            NessieListRow(title = text, titleLines = Int.MAX_VALUE, isEmphasized = role == "user")
        }
        if (error.isNotEmpty()) NessieErrorState(error, layout = NessieStateLayout.Inline)
        if (job == null) {
            ClientMarketingField(label("builder.designer.placeholder"), input, { input = it }, true)
            PageButton(label("builder.designer.ask"), enabled && input.isNotBlank(), onClick = ::start)
        } else {
            NessieSpinner(label = session.copy("Loading…"))
            PageButton(label("actions.cancel")) { job?.cancel() }
        }
    }
    return job != null
}
