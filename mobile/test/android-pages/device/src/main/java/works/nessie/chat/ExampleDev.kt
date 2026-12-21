package works.nessie.chat

import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

/** The standalone probe excludes the hosted Expo voice module. */
@Suppress("UNUSED_PARAMETER")
internal fun finishHostedCall(call: AgentCall, fault: String?) = Unit

internal class ExampleDev {
    private val thread = """{"id":"review","title":"Review the print proof","projectTitle":"Print studio",
        "updatedAt":"2026-12-18T09:30:00Z","canOrganize":true,"section":"active","status":"ready"}"""
    private val messages = JSONArray("""[{"id":"query","kind":"assistant","text":"Which paper should I use?"}]""")
    private val session = "/api/v1/executors/studio/t3-sessions/review"
    private val coding = "/api/v1/executors/studio/coding-sessions/print"
    private var attempt = 0

    suspend fun answer(path: String, body: String?): String? {
        val result = when (path.substringBefore('?')) {
            "$DEV_API/work" -> """{"items":[{"taskId":"paper","title":"Choose paper","stage":"working"}]}"""
            "$DEV_API/machines/t3-sessions" -> """[{"executorId":"studio","label":"Studio Mac","enabled":true,
                "available":true,"snapshot":{"environmentId":"print","rows":[$thread]}}]"""
            "/api/v1/executors/executor-sessions/catalog" -> """{"sections":[{"source":"codex","availability":"reported",
                "rows":[{"executorId":"studio","executorLabel":"Studio Mac","sessionId":"print","title":"Build the preview"}]}]}"""
            session -> """{"machineLabel":"Studio Mac","environmentId":"print","threadId":"review",
                "session":$thread,"bridgeReady":true,"canSend":true,"messages":$messages,
                "hasMoreHistory":true,"historyCursor":"before1","providers":[],"runs":[]}"""
            "$session/history" -> """{"messages":[{"id":"start","kind":"user","text":"Prepare the proof."}],"hasMoreHistory":false}"""
            "$session/send" -> {
                val input = JSONObject(requireNotNull(body))
                messages.put(cardJson("id" to "nessie-" + input.text("clientActionId"), "kind" to "user", "text" to input.text("message")))
                """{"delivered":true,"notifiedAgents":0,"steeredAt":"2026-12-18T09:30:00Z"}"""
            }
            "$coding/detail" -> """{"state":"native","identity":{"source":"codex","executorId":"studio","sessionId":"print"}}"""
            "$coding/view" -> """{"online":true,"executorLabel":"Studio Mac","canInteract":false,
                "session":{"title":"Build the preview"},"conversation":{"messages":[
                {"id":"one","role":"assistant","parts":[{"kind":"text","text":"The preview is ready."}]}]}}"""
            else -> return null
        }
        if (body == null && attempt++ < 4) delay(3500)
        return """{"data":$result}"""
    }
}
