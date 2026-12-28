package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** A new project: its Overview, the interview it offers and two cards of questions. */
internal class ExampleProject {
    private val root = "/api/v1/tasks/projects/press"
    private val cards = listOf("c0000000-0000-4000-8000-000000000001", "c0000000-0000-4000-8000-000000000002")
    private val answers = mutableMapOf<String, JSONObject>()
    private var started = false
    private var needed = true

    /** The interview's conversation, empty until it starts. */
    val messages: List<JSONObject>
        get() = if (!started) emptyList() else listOf(JSONObject("""{"id":"opening","role":"user",
            "content":"Grill me about this project.","createdAt":"2026-12-22T09:00:00Z","attachmentCount":0,
            "author":{"id":"me","displayName":"Jamie"}}""")) + cards.take(answers.size + 1).map { id ->
            JSONObject("""{"id":"message-$id","role":"assistant","content":"Questions","attachmentCount":0,
                "createdAt":"2026-12-22T09:01:00Z","author":{"id":"cto","displayName":"CTO"},
                "metadata":{"agentCard":{"schemaVersion":1,"cardId":"$id"}}}""")
        }

    private fun questions(first: Boolean) = if (first) """[
        {"type":"choice","key":"platforms","label":"Where do people use it?","mode":"multiple","options":[
            {"value":"web","label":"Web","description":"One build for every device. Quickest to ship and to change."},
            {"value":"flutter","label":"Flutter app","description":"One codebase for iOS and Android, with its own look."},
            {"value":"native","label":"Native apps","description":"Best feel and newest system features. Two codebases."}]},
        {"type":"choice","key":"audience","label":"Who is it for?","mode":"single","options":[
            {"value":"self","label":"Just us","description":"No sign-up, billing or separate customer spaces."},
            {"value":"others","label":"Other companies","description":"Each needs its own space, people and data."}]}]"""
    else """[{"type":"choice","key":"languages","label":"Which languages at launch?","mode":"single","options":[
            {"value":"one","label":"English only","description":"Text still goes through translation files from day one."},
            {"value":"many","label":"Several","description":"Adds translation and layout checks to every release."}]}]"""

    private fun card(id: String): String {
        val first = id == cards[0]
        val answer = answers[id]
        val card = JSONObject("""{"cardId":"$id","messageId":"message-$id","threadId":"proof","agentId":"cto",
            "agentName":"CTO","title":"${if (first) "Product and platforms" else "Languages"}",
            "subtitle":"Card ${if (first) 1 else 2} of 2","service":null,"expiresAt":null,"waitingFor":[],
            "message":"${if (first) "I would start on the web: you can change it daily while the product settles." else "One left."}",
            "status":"${if (answer == null) "open" else "resolved"}","action":"${if (answer == null) "respond" else "none"}",
            "blocks":${questions(first)},"actions":[{"key":"send","label":"Send answers","style":"primary","submits":true}]}""")
        return card.put("resolution", answer ?: JSONObject.NULL).toString()
    }

    fun response(path: String, method: String?, body: JSONObject?): String? = when (path.substringBefore('?')) {
        root -> """{"id":"press","name":"Print shop","abbreviation":"PRESS","description":"Order prints online"}"""
        "$root/boards" -> """[{"id":"main","name":"Board","columns":[{"id":"todo"},{"id":"doing"},{"id":"done"}]}]"""
        "$root/quality-readiness" -> {
            if (method == "PUT") {
                check(body?.text("dismissCheckId") == "project_brief")
                needed = false
            }
            val open = if (started) """{"channelId":"room","threadId":"proof"}""" else "null"
            val kickoff = if (needed) """{"agentId":"cto","agentName":"CTO","channelId":"room",
                "needsBinding":true,"needsJoin":true,"started":$open}""" else "null"
            """{"canManage":true,"kickoff":$kickoff,"needsAction":[${waiting.joinToString(",")}]}"""
        }
        "/api/v1/integrations/dashboards" -> "[]"
        "/api/v1/integrations/deeptest/projects/press" -> architecture
        "/api/v1/integrations/deeptest/projects/press/findings/weakness-0" -> weakness
        "/api/v1/integrations/deeptest/inference" ->
            """{"options":[{"id":"external","available":true},{"id":"nessie","available":false}]}"""
        "/api/v1/tasks" -> """[{"id":"one","status":"in_progress"},{"id":"two","status":"done"}]"""
        "/api/v1/messaging/channels/room/join" -> "{}"
        "/api/v1/agents/cto/bindings" -> {
            check(body?.text("channelId") == "room")
            "{}"
        }
        "/api/v1/agents/cto/conversations" -> {
            check(body?.text("clientMessageId").orEmpty().matches(Regex("project-kickoff:press:[a-zA-Z-]+:room")))
            check(!body?.text("message").isNullOrBlank() && !body?.text("title").isNullOrBlank())
            started = true
            """{"conversation":{"id":"proof","channel":{"id":"room"}}}"""
        }
        else -> cards.firstOrNull { path.startsWith("/api/v1/agents/agent-cards/$it") }?.let { id ->
            if (path.endsWith("/respond")) {
                answers[id] = JSONObject().put("actionKey", "send").put("actionLabel", "Send answers").put("byName", "Jamie")
                    .put("values", body?.obj("values")).put("ownAnswers", body?.obj("ownAnswers"))
                """{"status":"resolved"}"""
            } else card(id)
        }
    }

    private val weaknesses: List<String>
        get() = listOf(
            Triple("Orders are priced in three places", "high", "src/orders"),
            Triple("The print queue has no retry", "medium", "src/printing"),
            Triple("Screens read the database directly", "medium", "src/screens"),
        ).mapIndexed { index, (title, severity, area) ->
            val decision = if (index == 2) "ticket" else "new"
            val ticket = if (index == 2) """{"id":"ticket","key":"PRESS-12","progress":"todo"}""" else "null"
            """{"id":"weakness-$index","title":"$title","severity":"$severity","confidence":"confirmed",
                "decision":"$decision","ignored":null,"area":"$area","where":"$area/index.ts:${index + 4}",
                "rule":{"key":"one-home","title":"Each rule has one home"},"ticket":$ticket}"""
        }

    /** The first weakness in full. */
    private val weakness: String
        get() {
            val finding = JSONObject("""{"statement":"The basket, the invoice and the export each work out the price of an order.",
                "foundAt":"2026-12-22T09:20:00Z","fixBy":"2026-12-29T09:20:00Z",
                "scoring":{"exploitability":3,"exposure":3,"impact":3},
                "found":["Each copy rounds in its own way, so an invoice can differ from what was paid."],
                "impact":["A new discount has to be added in three places, and the one forgotten charges the old price."],
                "path":[],"fix":["Give the price one function and call it from all three."],"checklist":[],
                "evidence":[{"path":"src/orders/index.ts","startLine":4,"highlight":[5,5],"verified":true,"lines":[
                    "const price = (order: Order) =>","  Math.round(order.pages * order.rate)",""]}],
                "secondOpinion":{"state":"agreed","text":"The export rounds each page and not the order."}}""")
            val summary = JSONObject(weaknesses[0])
            summary.keys().forEach { finding.put(it, summary.get(it)) }
            return """{"finding":$finding,"projectName":"Print shop","security":false,"canEdit":true,"commit":"8a2e90d"}"""
        }

    /** The Architecture section's review: two weaknesses still to decide and one with its ticket. */
    private val architecture: String
        get() = """{"project":{"id":"press","name":"Print shop","security":false,"canEdit":true,
                "defaultTracks":["architecture"],
                "repository":{"host":"github","label":"print/shop","branch":"main","hasToken":true},
                "review":{"id":"structure","state":"finished","branch":"main","commit":"8a2e90d","parts":[],
                "startedAt":"2026-12-22T09:00:00Z","finishedAt":"2026-12-22T09:30:00Z","findings":3}},
                "reviewId":"structure","reviews":[],"coverage":null,"reports":[],"memberCount":0,"members":[],
                "findings":[${weaknesses.joinToString(",")}]}"""

    private val waiting = listOf(
        Triple("Which paper do we stock?", "waiting_person", 5), Triple("Connect the card reader", "waiting_machine", 26),
        Triple("Price calculator", "merged", 3), Triple("Order emails", "idle", 2),
    ).mapIndexed { index, (title, reason, hours) ->
        val since = wireTime(java.util.Date(System.currentTimeMillis() - hours * 3_600_000L))
        """{"id":"stall-$index","kind":"stuck_ticket","tone":"attention","title":"$title","reason":"$reason",
            "since":"$since","href":"/projects/press/board?task=stall-$index"}"""
    } + """{"id":"trigger","kind":"trigger_health","tone":"stopped","title":"Nightly price import",
        "href":"/projects/press/settings"}"""
}
