package works.nessie.chat

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import org.json.JSONObject

/** No network permission, Expo runtime or sign-in. Only the route grant and its responses are fixtures. */
class PagesProbe : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val language = intent.getStringExtra("language")
        val launch = PageCopy.read(this, language, true)
        val words = PageCopy.read(this, language, false)
        val responses = ExampleTeam()
        setContent {
            var history by remember { mutableStateOf(listOf("/channels")) }
            fun back() { if (history.size > 1) history = history.dropLast(1) }
            BackHandler(history.size > 1) { back() }
            PagesTheme(words, emptyMap()) {
                Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                    val path = history.last()
                    key(path) {
                        if (path == "/channels") {
                            ChannelsLaunch(launch) { if (it != path) history += it }
                        } else {
                            val session = remember {
                                PageSession(PageRoute("test", path, "team", "me", "org", 1),
                                    words, { true }, responses::request) { id, target ->
                                    if (id == "navigate" && target.startsWith("/comms/tasks")) {
                                        history = if (path.substringBefore('?') == target.substringBefore('?'))
                                            history.dropLast(1) + target else history + target
                                    }
                                    else back()
                                }
                            }
                            AndroidDestination(session)
                        }
                    }
                }
            }
        }
    }
}

private class ExampleTeam {
    private var unread = true
    private var fail = true
    private var active = true
    private var status = "assigned"
    private var due = "2026-12-21T10:30:00Z"
    private val taskId = "890df18a-a83f-46d6-8718-e03c7cb45702"
    private fun task() = """{"clientLabel":"Rowan Studio","task":{"id":"$taskId","title":"Confirm the print run",
        "status":"$status","dueDate":"$due","assigneeName":"Alex","clientReference":{
        "teamId":"team","provider":"deepcrm","objectId":"people","recordId":"rowan"}}}"""

    suspend fun request(options: Map<String, String>, receive: ((PageEvent) -> Unit)?): String {
        val path = options.getValue("path")
        val body = options["body"]?.let { JSONObject(it) }
        delay(150)
        val data = when (path.substringBefore('?')) {
            "/api/v1/messaging/alerts/summary" -> """{"unreadCount":${if (unread) 1 else 0}}"""
            "/api/v1/messaging/alerts/read" -> { unread = false; "{}" }
            "/api/v1/messaging/alerts" -> {
                if (fail) { fail = false; throw PageFailure("HTTP_503") }
                if (!unread && path.contains("unread=true")) "[]" else
                    """[{"id":"a","kind":"task_due","taskId":"$taskId","createdAt":"2026-12-18T09:30:00Z",
                        "readAt":${if (unread) "null" else "true"}}]"""
            }
            "/api/v1/messaging/channels/inbox/mark-read" -> { active = false; "{}" }
            "/api/v1/messaging/channels/inbox/unread" -> if (!active) "{}" else
                """{"direct":[{"label":"Alex","channelId":"room","preview":"Are the proofs ready?","unreadCount":2}]}"""
            "/api/v1/messaging/channels/inbox/threads" -> if (!active) "{}" else
                """{"items":[{"threadId":"proof","channelId":"room","threadTitle":"Proofs","rootMessageId":"one",
                    "latestReply":{"id":"two","content":"Ready to print."},"unread":true}],"unreadTotal":1}"""
            "/api/v1/messaging/threads/proof/read" -> { active = false; "{}" }
            "/api/v1/comms/tasks/people" -> """[{"id":"me","displayName":"Alex"}]"""
            "/api/v1/comms/tasks" -> if (path.contains("state=overdue") ||
                path.contains("state=history") != (status != "assigned")) """{"items":[]}"""
                else """{"items":[${task()}],"meta":{}}"""
            "/api/v1/comms/tasks/$taskId" -> {
                when (body?.text("action")) {
                    "complete" -> status = "done"
                    "reschedule" -> due = body.text("dueDate")
                    "cancel" -> status = "cancelled"
                }
                task()
            }
            else -> error("No such fixture response")
        }
        return """{"data":$data}"""
    }
}
