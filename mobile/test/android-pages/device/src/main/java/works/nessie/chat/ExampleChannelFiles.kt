package works.nessie.chat

import org.json.JSONObject

/** Walk from Details through Members or a shared file, then return to the original message. */
internal class ExampleChannelFiles {
    private val space = "aacc757a-7911-4720-a54e-5037320fad56"
    private val folder = "132f5d58-91cb-4b6a-ad76-1fb49a07639d"
    private val home = """{"id":"$space","spaceId":"$space","name":"Studio","agentName":"Studio",
        "ownerAgentId":"studio","agentId":"studio","canRead":true,"canWrite":true}"""
    private val proofs = """{"id":"$folder","spaceId":"$space","title":"Proofs","kind":"folder","status":"published"}"""
    private var saved: JSONObject? = null
    private val files = listOf("Alex Morgan" to "First proof", "Jamie" to "Press updates").mapIndexed { i, (name, title) ->
        val sent = "2026-12-18T0${9 - i}:30:00Z"
        """{"id":"dddd7c68-c152-4973-852a-2db54c4f533$i","messageId":"one","threadId":"proof",
            "filename":"Layout.md","mime":"text/markdown","sizeBytes":"125","createdAt":"$sent",
            "source":{"authorName":"$name","threadTitle":"$title","sentAt":"$sent","rootMessageId":null}}"""
    }

    fun answer(path: String, body: String?, direct: Boolean): String? {
        val route = path.substringBefore('?')
        val result = when {
            route == "/api/v1/messaging/channels/room/files" -> files.joinToString(",", "[", "]")
            route == "/api/v1/messaging/channels/room/messages/search" ->
                """[{"id":"one","threadId":"proof","authorName":"Alex Morgan","snippet":"Are the proofs ready?",
                    "createdAt":"2026-12-18T09:30:00Z"}]"""
            route == "/api/v1/messaging/channels/room/members" ->
                """[{"userId":"me","displayName":"Jamie"},{"userId":"alex","displayName":"Alex Morgan","guest":true}]"""
            route == "/api/v1/messaging/channels/room" && !direct ->
                """{"channel":{"id":"room","type":"standard","scope":"standalone","name":"Print studio",
                    "defaultThreadId":"proof","viewerCanManageAgents":true,"viewerIsMember":true,
                    "viewerCanManage":true,"viewerCanPost":true}}"""
            route == "/api/v1/agents/studio/docs" -> """{"space":$home}"""
            route == "/api/v1/knowledge/root" -> """{"agentHomes":[$home],"projects":[],"shared":[]}"""
            route == "/api/v1/knowledge/directory/spaces/$space" -> """{"root":$home,"rootKind":"agent","space":$home}"""
            route == "/api/v1/knowledge/spaces/$space" -> home
            route == "/api/v1/knowledge/spaces/$space/page-summaries" ->
                listOfNotNull(proofs, saved?.toString()).joinToString(",", "[", "]")
            route.startsWith("/api/attachments/") && route.endsWith("/save-to-docs") -> {
                val request = JSONObject(requireNotNull(body))
                check(request.getString("spaceId") == space)
                val id = request.getString("key")
                saved = JSONObject().put("id", id).put("spaceId", space).put("title", "Layout.md")
                    .put("kind", "file").put("status", "published").put("parentPageId", request.opt("parentPageId"))
                    .put("mime", "text/markdown").put("sizeBytes", "125")
                """{"pageId":"$id","spaceId":"$space","path":"/knowledge-base/spaces/$space/items/$id"}"""
            }
            route == "/api/v1/knowledge/pages/$folder" -> proofs
            route == "/api/v1/knowledge/pages/${saved?.id}" -> saved.toString()
            route.startsWith("/api/v1/knowledge/directory/pages/") ->
                """{"page":${if (route.endsWith(folder)) proofs else saved},"listInSpace":true,"home":$home}"""
            route == "/api/v1/messaging/threads/proof/reminders" -> "[]"
            else -> return null
        }
        return """{"data":$result}"""
    }
}
