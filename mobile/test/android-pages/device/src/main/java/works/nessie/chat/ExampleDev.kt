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
    private fun history(start: Int, end: Int) = JSONArray().apply {
        for (index in start..end) put(cardJson("id" to "proof-$index", "kind" to "assistant",
            "text" to "Print proof $index. Check the margins before printing."))
    }
    private val messages = history(33, 48).put(cardJson("id" to "query", "kind" to "assistant",
        "text" to "Which paper should I use?"))
    private val session = "/api/v1/executors/studio/t3-sessions/review"
    private val coding = "/api/v1/executors/studio/coding-sessions/print"
    private var attempt = 0
    private val controller by lazy { ProbeController() }

    suspend fun answer(path: String, body: String?): String? {
        val result = when (path.substringBefore('?')) {
            "$DEV_API/builderella" -> controller.hosts()
            "$DEV_API/builderella/exchange" -> controller.respond(JSONObject(requireNotNull(body)))
            "/api/v1/integrations/deeptest/access" -> """{"access":{"organisation":"Print studio",
                "identity":{"state":"verified","name":"Sky"},"agreement":{"state":"signed","by":"Sky"}},
                "document":{"version":"1","sections":[{"id":"intro","title":"Scope","paragraphs":["Example terms."]}]}}"""
            "/api/v1/integrations/deeptest/projects" -> """{"locked":false,"people":[{"name":"Sky","state":"verified"}],
                "projects":[{"id":"print","name":"Proof reader","repository":{"label":"print/studio"},
                "review":{"state":"finished"},"open":{"medium":1}}]}"""
            "/api/v1/integrations/deeptest/projects/print" -> """{"project":{"id":"print"},"findings":[
                {"ticket":{"id":"ticket","key":"SEC-85","progress":"doing"}}]}"""
            "$DEV_API/work" -> """{"items":[{"taskId":"paper","title":"Choose paper","stage":"working"}]}"""
            "$DEV_API/features" -> """{"otherSessions":false}"""
            "$DEV_API/machines/t3-sessions" -> """[{"executorId":"studio","label":"Studio Mac","enabled":true,
                "available":true,"snapshot":{"environmentId":"print","rows":[$thread]}}]"""
            "/api/v1/executors/executor-sessions/catalog" -> """{"sections":[{"source":"codex","availability":"reported",
                "rows":[{"executorId":"studio","executorLabel":"Studio Mac","sessionId":"print","title":"Build the preview"}]}]}"""
            session -> """{"machineLabel":"Studio Mac","environmentId":"print","threadId":"review",
                "session":$thread,"bridgeReady":true,"canSend":true,"messages":$messages,
                "hasMoreHistory":true,"historyCursor":"before1","providers":[],"runs":[]}"""
            "$session/history" -> when (android.net.Uri.parse(path).getQueryParameter("cursor")) {
                "before1" -> """{"messages":${history(17, 33)},"hasMoreHistory":true,"nextCursor":"before+2=/"}"""
                "before+2=/" -> """{"messages":${history(1, 17)},"hasMoreHistory":false}"""
                else -> throw PageFailure("INVALID_CURSOR")
            }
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
