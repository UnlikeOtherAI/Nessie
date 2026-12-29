package works.nessie.chat

import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

internal class ExampleDev {
    private val thread = """{"id":"review","title":"Review the print proof","projectTitle":"Print studio",
        "projectMonogram":"PS","branch":"proof/margins","provider":"codex","model":"Proofreader",
        "pullRequestCount":1,"updatedAt":"2026-12-18T09:30:00Z","canOrganize":true,"section":"active","status":"ready"}"""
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
                "projects":[{"id":"print","name":"Proof reader",
                "repository":{"host":"github","label":"print/studio","branch":"main"},
                "review":{"state":"finished"},"open":{"medium":1}}]}"""
            "/api/v1/integrations/deeptest/projects/print" -> """{"project":{"id":"print","name":"Proof reader",
                "security":true,"canEdit":true,"defaultTracks":["security"],
                "repository":{"host":"github","label":"print/studio","branch":"main","hasToken":true},
                "review":{"id":"proofs","state":"finished","branch":"main","commit":"4f1c2ab","parts":[],
                "startedAt":"2026-12-22T09:00:00Z","finishedAt":"2026-12-22T09:20:00Z","findings":1}},
                "reviewId":"proofs","reviews":[],"coverage":null,"reports":[],"memberCount":1,"members":[],
                "findings":[{"id":"proofs","title":"Proofs open without a sign-in","severity":"medium",
                "confidence":"confirmed","decision":"ticket","ignored":null,"area":"src/proofs",
                "rule":{"key":"access","title":"A proof is shown only to its owner"},"where":"src/proofs/open.ts:12",
                "ticket":{"id":"ticket","key":"SEC-85","progress":"doing"}}]}"""
            "$DEV_API/work" -> """{"items":[{"taskId":"paper","title":"Choose paper","stage":"working"}]}"""
            "$DEV_API/work/paper" -> """{"taskId":"paper","title":"Choose paper","stage":"working","sessions":[],
                "events":[],"usage":{"missingRuns":4,"agentRows":[
                {"billing":"billed","provider":"anthropic","model":"claude-sonnet-4-5","calls":5,
                "inputTokens":420000,"cacheReadTokens":310000,"cacheWriteTokens":40000,"outputTokens":8400},
                {"billing":"local","provider":"openai-compatible","model":"cli:codex","calls":12,
                "inputTokens":980000,"cacheReadTokens":null,"cacheWriteTokens":null,"outputTokens":11200}],"rows":[
                {"role":"implementer","provider":"codex","models":["gpt-6.2-astra"],"effort":"high","runs":6,
                "failedRuns":1,"restarts":2,"incompleteRuns":0,"inputTokens":18432120,"cacheReadTokens":16904448,
                "outputTokens":96310},
                {"role":"reviewer","provider":"claudeAgent","models":["claude-opus-5-5"],"effort":"medium","runs":2,
                "failedRuns":0,"restarts":0,"incompleteRuns":1,"inputTokens":2140900,"cacheReadTokens":0,
                "outputTokens":null}]}}"""
            "$DEV_API/features" -> """{"otherSessions":false}"""
            "$DEV_API/machines/t3-sessions" -> """[{"executorId":"studio","label":"Studio Mac","enabled":true,
                "available":true,"snapshot":{"environmentId":"print","rows":[$thread]}}]"""
            "/api/v1/executors/executor-sessions/catalog" -> """{"sections":[{"source":"codex","availability":"reported",
                "rows":[{"executorId":"studio","executorLabel":"Studio Mac","sessionId":"print","title":"Build the preview"}]}]}"""
            session -> """{"machineLabel":"Studio Mac","environmentId":"print","threadId":"review",
                "session":$thread,"bridgeReady":true,"canSend":true,"messages":$messages,
                "thread":{"worktreePath":"/studio/proof"},"hasMoreHistory":true,"historyCursor":"before1",
                "providers":[{"provider":"codex","models":["Proofreader","Editor"]}],"runs":[]}"""
            "$session/inspect" -> if (JSONObject(requireNotNull(body)).text("kind") == "diff") {
                """{"result":{"diff":"-margin: 4mm;\n+margin: 6mm;"}}"""
            } else """{"result":{"entries":[{"path":"cover.css"},{"path":"proof.pdf"}]}}"""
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
