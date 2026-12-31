package works.nessie.chat

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import works.nessie.ui.LocalNessiePalette
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.awaitCancellation
import org.json.JSONArray
import org.json.JSONObject

/**
 * No Expo runtime or sign-in. Only the route grant and its responses are fixtures. The family walk
 * alone uses the network, to read a loopback example server (FamilyServer).
 */
class PagesProbe : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        checkMentionDelivery()
        val language = intent.getStringExtra("language")
        val launch = PageCopy.read(this, language, true)
        getSharedPreferences("nessie-launch", MODE_PRIVATE).edit().putString("origin", "https://example.invalid").apply()
        if (intent.getBooleanExtra("clearMenu", false)) ChannelsLaunchCache.clear(this)
        val channelWalk = intent.data?.host == "channels"
        val direct = if (channelWalk && intent.data?.path == "/direct") "studio" else intent.getStringExtra("direct")
        val financeScope = intent.data?.host == "finance"
        val family = intent.getStringExtra("familyOrigin")
            ?.let { FamilyServer(it, intent.getStringExtra("familyToken") ?: "parent") }
        val team = if (family != null) FAMILY_TEAM else if (financeScope) SAMPLE_FINANCE_TEAM else "team"
        val organization = if (family != null) FAMILY_ORG else if (financeScope) SAMPLE_FINANCE_ORG else "org"
        val responses = ExampleTeam(ExampleClients(getSharedPreferences("reply-server", MODE_PRIVATE), intent.getStringExtra("fault")),
            intent.getStringExtra("ticketGate").orEmpty(), intent.getStringExtra("approval"),
            intent.getBooleanExtra("guest", false), direct, team, organization, cacheDir, if (channelWalk) "channels" else intent.data?.path.takeIf { financeScope })
        setContent {
            var history by remember { mutableStateOf(listOf(intent.getStringExtra("path") ?: when (intent.data?.host) {
                "channels" -> when (intent.data?.path) {
                    "/direct" -> "/channels/room/threads/proof?tab=files"
                    "/members" -> "/channels/room/info/members"
                    "/files" -> "/channels/room/files"
                    "/search" -> "/channels/room/search"
                    "/unread" -> "/channels/inbox/unread?section=direct"
                    else -> "/channels/room/info"
                }
                "news" -> "/news"
                "dev" -> if (intent.data?.path == "/history") "/dev/t3/studio/review" else "/dev"
                "admin" -> when (intent.data?.path) {
                    "/sessions" -> "/admin/computers/sessions"
                    "/checklist" -> "/admin/agents/526d9dbf-5650-4410-98a9-000000000001/todo-templates/526d9dbf-5650-4410-98a9-000000000002"
                    "/mailbox" -> "/admin/agents/526d9dbf-5650-4410-98a9-000000000001/mailbox"
                    "/announcements" -> "/admin/advanced/announcements"
                    "/push" -> "/admin/advanced/push"
                    "/browsers" -> "/admin/advanced/browsers"
                    "/templates" -> "/admin/advanced/agent-templates"
                    "/notifications" -> "/admin/personal/notifications"
                    else -> "/admin/agents"
                }
                "finance" -> when (intent.data?.path) {
                    "/issuer" -> "/admin/finance?section=issuer"
                    "/issuer-first" -> "/finance/live/issuer?entityId=$NEW_ISSUER_ENTITY"
                    "/appearance" -> "/admin/finance?section=issuer&tab=appearance"
                    "/series" -> "/admin/finance?section=issuer&tab=series"
                    "/employers" -> "/admin/finance?section=employers"
                    "/runs" -> STAFF_ROOT
                    "/run" -> "$RUNS_ROOT/$SAMPLE_DRAFT_RUN"
                    "/worker" -> "$RUNS_ROOT/$SAMPLE_DRAFT_RUN/people/$SAMPLE_PERSON"
                    "/run-total" -> "$RUNS_ROOT/$SAMPLE_PERIOD?tab=totals"
                    "/paid" -> "$RUNS_ROOT/$SAMPLE_PERIOD?tab=payments"
                    "/staff-slip" -> "$STAFF_ROOT/payslips/$SAMPLE_PAYSLIP"
                    "/import-people" -> "$PEOPLE_ROOT/import"
                    "/import-pay" -> "$RUNS_ROOT/$SAMPLE_DRAFT_RUN/import"
                    "/import-hours" -> "$RUNS_ROOT/$SAMPLE_DRAFT_RUN/import?kind=hours"
                    "/people" -> PEOPLE_ROOT
                    "/contract" -> "$PEOPLE_ROOT/$SAMPLE_PERSON?tab=contract"
                    "/tax" -> "$PEOPLE_ROOT/$SAMPLE_PERSON?tab=tax"
                    "/preferences" -> "/admin/finance?section=payroll"
                    "/access" -> "/admin/finance?section=access"
                    "/businesses" -> "/admin/finance?section=entities"
                    "/compliance" -> "/finance/live/compliance"
                    "/calendar" -> "/finance/live/compliance?entityId=47a557e7-e55f-40e8-9744-851f96676f1d"
                    "/registers" -> "/finance/live/compliance?tab=registers"
                    "/catalogue" -> "/finance/live/compliance?tab=catalogue"
                    "/payments" -> SETTLEMENT_ROOT
                    "/payment" -> "$SETTLEMENT_ROOT/$SAMPLE_PAYMENT"
                    "/issued" -> "/finance/live/invoices"
                    "/invoice" -> "/finance/live/invoices/$SAMPLE_PREPARATION"
                    "/credits" -> "/finance/live/credits"
                    "/credit-history" -> "/finance/live/credits/$SAMPLE_CREDIT?throughSequence=5"
                    "/preparations" -> "/finance/live/invoices?tab=prepared"
                    "/prepared" -> "/finance/live/invoices/preparations/$SAMPLE_PREPARATION"
                    "/drafts" -> DRAFT_ROOT
                    "/invoice-drafts" -> "/finance/live/invoices?tab=drafts"
                    "/draft" -> "$DRAFT_ROOT/$SAMPLE_DRAFT"
                    "/draft-review" -> "$DRAFT_ROOT/$REVIEW_DRAFT?tab=lines"
                    "/draft-lines" -> "$DRAFT_ROOT/$SAMPLE_DRAFT?tab=lines"
                    "/draft-recovery" -> "$DRAFT_ROOT/$LOST_REPLY?tab=document"
                    "/draft-conflict" -> "$DRAFT_ROOT/$OTHER_EDIT?tab=document"
                    "/customers" -> CUSTOMER_ROOT
                    "/old-source" -> "$CUSTOMER_ROOT/deepcrm/$team/$SAMPLE_FINANCE_ORG/firms/old"
                    "/banks" -> "/admin/finance"
                    "/return" -> "/admin/finance?bankReturn=" + SAMPLE_BANK
                    "/rates" -> "/admin/finance?section=reporting&rateFrom=GBP&rateTo=EUR&rateDate=2026-11-02"
                    "/templates" -> CASH_ROOT + "templates"
                    "/schedules" -> CASH_ROOT + "schedules"
                    "/book" -> CASH_RECEIPTS + SAMPLE_RECEIPT
                    "/upload" -> CASH_RECEIPTS + "edit/receipt"
                    "/reports" -> CASH_ROOT + "reports?since=2026-11-01&until=2026-11-30"
                    "/statements" -> CASH_ROOT + "reports?view=accounting&from=2026-11-01&until=2026-11-30"
                    "/labels" -> "/admin/finance?section=labels"
                    "/entry" -> CASH_ROOT + "transactions/4917d146-eda0-43bd-96f7-83f57ef98d94"
                    "/ledger" -> LEDGER
                    "/history" -> "$LEDGER/history?throughSequence=5"
                    "/sources" -> "$LEDGER/sources"
                    "/close" -> "$LEDGER/close"
                    "/month" -> "/finance/live/month-end"
                    "/lookup" -> CASH_ROOT + "operations?key=de4f0882-19c1-4738-b67b-85f41d8df721"
                    "/accounts" -> CASH_ROOT + "accounts"
                    "/movements" -> CASH_ROOT + "transactions"
                    "/bank" -> BANK_ROOT
                    "/line" -> BANK_ROOT + "/" + SAMPLE_LINE
                    "/statement" -> BANK_ROOT + "/" + SAMPLE_STATEMENT + "?tab=statements"
                    "/csv" -> BANK_ROOT + "/import?account=fe4f0882-19c1-4738-b67b-85f41d8df721"
                    "/bills" -> SUPPLIER_ROOT + "bills"
                    "/supplier" -> SUPPLIER_ROOT + SAMPLE_SUPPLIER
                    "/bill" -> SUPPLIER_ROOT + SAMPLE_SUPPLIER + "?bill=" + SAMPLE_BILL
                    "/suppliers" -> CASH_ROOT + "suppliers"
                    "/menu", "/menu-employee", "/menu-payroll", "/menu-denied", "/menu-drafts" -> "/finance"
                    "/menu-missing" -> "/finance?entityId=retired"
                    "/home" -> "/finance/live"
                    "/missing" -> "/finance/live?entityId=removed"
                    "/review" -> "/finance/live/cash/receipts?tab=review"
                    "/time" -> "/finance/live/payroll/time"
                    "/hours" -> "$EMPLOYEE?tab=time"
                    "/payslips" -> "$EMPLOYEE?tab=payslips"
                    "/details" -> "$EMPLOYEE?tab=details"
                    else -> EMPLOYEE
                }
                else -> "/launch"
            })) }
            fun back() { if (history.size > 1) history = history.dropLast(1) }
            BackHandler(history.size > 1) { back() }
            val path = history.last()
            val words by produceState<PageCopy?>(null, path == "/launch") {
                value = if (path == "/launch") launch else withContext(Dispatchers.IO) {
                    PageCopy.read(this@PagesProbe, language, false)
                }
            }
            val copy = words?.takeIf { it.launch == (path == "/launch") } ?: return@setContent
            PagesTheme(copy, family?.look.orEmpty()) {
                Box(Modifier.fillMaxSize().background(LocalNessiePalette.current.surface).safeDrawingPadding()) {
                    key(path) {
                        if (path == "/launch") {
                            ReturningHome(launch) { event, target -> if (event == "navigate") history += target }
                            // A row waits for the live list, as it does while the app's session comes back.
                            LaunchedEffect(ChannelsLaunchCache.queued) {
                                if (ChannelsLaunchCache.queued) history += "/channels"
                            }
                        } else {
                            var revision by remember { mutableIntStateOf(1) }
                            val session = remember(revision) {
                                PageSession(PageRoute("test", path, team, family?.user ?: "me", organization, revision,
                                    generation = "test", origin = "https://example.invalid",
                                    teams = listOf(JSONObject().put("id", team)
                                        .put("name", if (family != null) "Carter family" else "Maple Studio"))).also {
                                        ChannelsLaunchCache.enter(this@PagesProbe, it)
                                        OutboxEdits.enter(it)
                                    },
                                    copy, { history.last() == path }, family?.let { it::request } ?: responses::request) { id, target ->
                                    if (id == "navigate") {
                                        history = if (path.substringBefore('?') == target.substringBefore('?'))
                                            history.dropLast(1) + target else history + target
                                    } else if (id == "renew") revision++
                                    else if (id in setOf("back", "close", "confirm", "open-or-missing")) back()
                                }
                            }
                            LaunchedEffect(path) {
                                val renew = intent.getIntExtra("renewAfterMs", 0)
                                if (renew > 0) { delay(renew.toLong()); revision++ }
                            }
                            CompositionLocalProvider(
                                LocalGrantRevision provides revision,
                                LocalPageCacheScope provides PageCacheScope(
                                    session.route.generation, session.route.address, session.route.owner,
                                ),
                            ) {
                                if (path == "/news") InstalledReleasePrompt(session)
                                AndroidDestination(session)
                            }
                        }
                    }
                }
            }
        }
    }
}

private class ExampleTeam(
    private val clients: ExampleClients, private val ticketGate: String, private val approval: String?,
    private val guest: Boolean, private val direct: String?,
    private val team: String, private val organization: String, private val cache: java.io.File,
    private val fixture: String?,
) {
    private val dev = ExampleDev()
    private val outbox = ExampleOutbox(clients.fault)
    private val liveProgress = ExampleLiveProgress()
    private val channelExample = if (fixture == "channels") ExampleChannelFiles() else null
    private val project = ExampleProject()
    private val finance = ExampleFinance(team, organization)
    private val approvalId = "aa403853-483b-4bac-89db-c6a804cac8cc"
    private val gate = "/api/v1/workflows/approvals/$approvalId"
    private var decision = "pending"
    private var savedToVault = false
    private val publication = JSONObject("""{"id":"action","role":"assistant","content":"Post the proof?",
        "createdAt":"2026-12-18T09:30:00Z","author":{"id":"agent","displayName":"Studio"},
        "metadata":{"approvalGate":{"approvalId":"$approvalId","toolName":"ticket_comment_add","status":"pending"}}}""")
    private val room = if (direct != null) """{"id":"room","type":"dm","defaultThreadId":"general",
        "viewerIsMember":true,"viewerCanPost":true}""" else """{"id":"room","name":"print-studio","scope":"${if (guest) "project" else "standalone"}",
        "projectId":${if (guest) "\"press\"" else "null"},"type":"public",
        "defaultThreadId":"proof","viewerIsMember":true,"viewerCanPost":true}"""
    private val parent = JSONObject("""{"id":"one","role":"user","content":"Are the proofs ready?",
        "createdAt":"2026-12-18T09:30:00Z","replyCount":1,"unreadReplyCount":1,"attachmentCount":0,
        "replyParticipantIds":["sam"],"reactions":[{"emoji":"👍","userId":"alex"}],
        "author":{"id":"alex","displayName":"Alex Morgan"}}""")
    private var stopped = false
    private var paused = false
    private var ran = false
    private val messages = mutableListOf(when (approval) {
        "activity" -> JSONObject("""{"id":"answer","role":"assistant","content":"rate_limit","attachmentCount":0,
            "createdAt":"2026-12-18T09:30:00Z","author":{"displayName":"Studio"},
            "metadata":{"postedByRunId":"run","agentFailureNotice":{"key":"rate_limit"}}}""")
        null -> parent
        else -> publication
    })
    private val replies = mutableListOf(JSONObject("""{"id":"two","role":"user","content":"Ready to print.\n~~~\nA4\n~~~\n[See tasks](/comms/tasks)",
        "createdAt":"2026-12-18T10:20:00Z","attachmentCount":0,"rootMessageId":"one",
        "author":{"id":"sam","displayName":"Sam Lee"}}"""))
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
        if (receive != null) {
            if (options["kind"] == "inboxActivity" && clients.fault == "activityInbox") {
                kotlinx.coroutines.delay(5_000)
                receive(PageEvent("event", "", ""))
                awaitCancellation()
            }
            if (clients.fault != "reconnect") awaitCancellation()
            receive(PageEvent("connected", "", "{}"))
            return ""
        }
        if (options["kind"] == "render") return when (options["action"]) {
            "contact" -> {
                val preview = """<body><div class="nessie-signup nessie-contact nessie-signup--classic">
                    <form><h2 class="nessie-title">Request a proof</h2>
                    <p class="nessie-description">Tell us about your print job</p>
                    <div class="indicates-required"><span>*</span> indicates required</div>
                    <div data-nessie-field="EMAIL"></div><div data-nessie-field="CHOICE"></div>
                    <div data-nessie-field="TICK"></div><div class="nessie-challenge cf-turnstile"></div>
                    <input type="submit" name="send" value="Request proof"></form></div></body>"""
                JSONObject().put("value", JSONObject().put("preview", preview)).toString()
            }
            "email" -> """{"value":"<h2>Print studio</h2><p>Come and see the new press at the studio this weekend.</p>"}"""
            else -> throw PageFailure("RENDER_FAILED")
        }
        val path = options.getValue("path")
        channelExample?.answer(path, options["body"], direct != null)?.let { return it }
        if (path.startsWith("$FINANCE_API/native/issuer/logo") || path.startsWith("$FINANCE_API/native/issuer/preview")) {
            return finance.branding(options, cache)
        }
        if (options["kind"] == "attachmentPreview" && path.startsWith("$FINANCE_API/native/artifacts/download")) {
            return finance.download(path, cache)
        }
        if (fixture in setOf("/menu-employee", "/menu-payroll", "/menu-drafts")) {
            val route = path.substringBefore('?')
            if (route == "/api/v1/comms/crm-authorities") throw PageFailure("HTTP_403")
            if (route.startsWith("$FINANCE_API/") && !route.startsWith("$FINANCE_API/me/") &&
                route != "$FINANCE_API/terms/status") {
                val payroll = fixture == "/menu-payroll" && route.startsWith("$FINANCE_API/payroll")
                val drafting = fixture == "/menu-drafts" && route.startsWith("$FINANCE_API/drafts")
                if (!payroll && !drafting) throw PageFailure("HTTP_403")
            }
        }
        finance.answer(path, options["body"])?.let { return it }
        dev.answer(path, options["body"])?.let { return it }
        val body = options["body"]?.let { JSONObject(it) }
        delay(150)
        outbox.response(path, options["method"], body)?.let { return JSONObject().put("data", JSONObject(it)).toString() }
        project.response(path, options["method"], body)?.let { return """{"data":$it}""" }
        liveProgress.response(path, options["method"])?.let { return """{"data":$it}""" }
        val data = when (path.substringBefore('?')) {
            "/api/v1/billing-platform/news" ->
                """{"articles":[],"unreadCount":0,"notificationsMuted":false,"internalNotes":true}"""
            "/api/v1/billing-platform/news/internal-release-notes" ->
                """{"notes":[{"id":"sample","title":"Private sample","changes":["For reviewers only."]}]}"""
            "/api/v1/executors/browser-cloud/connections" -> {
                if (body?.optString("projectId") != "proof") throw PageFailure("REFUSED")
                check(body.optString("scope") == "platform" && body.optString("apiKey").isNotBlank())
                """{"id":"accepted"}"""
            }
            gate -> """{"id":"$approvalId","toolName":"ticket_comment_add","status":"$decision",
                "canResolve":true,"context":{"publicationPreview":true}}"""
            "$gate/ticket-comment" -> {
                val files = if (approval == "broken") "[null]" else "[]"
                """{"approvalId":"$approvalId","body":"Can we publish the proof?","awaitsAnswer":true,
                  "state":"$decision","files":$files,"destination":{"provider":"linear","ticketTitle":"Studio proof",
                  "externalKey":"PROOF-1"}}"""
            }
            "$gate/resolve" -> {
                check(approval == "ready" || body?.text("resolution") == "rejected")
                decision = requireNotNull(body).getString("resolution")
                """{"id":"$approvalId","toolName":"ticket_comment_add","status":"$decision"}"""
            }
            "/api/auth/me" -> if (fixture == "/menu-denied") {
                """{"context":{"teamId":"$team","organizationId":"$organization","allowedSections":[]},"user":{"id":"me"}}"""
            } else if (direct != null) {
                """{"context":{"teamId":"team","allowedSections":["channels"]},"user":{"id":"me","displayName":"Jamie"}}"""
            } else if (guest) {
                """{"context":{"teamId":"team","standing":"guest"},"user":{"id":"me","displayName":"Jamie"}}"""
            } else """{"context":{"teamId":"$team","organizationId":"$organization"},"session":{"sessionId":"sample"},
                "user":{"id":"me","displayName":"Jamie","roleIds":["admin"]}}"""
            "/api/v1/workflows" -> """[{"id":"template","name":"Send proofs"}]"""
            "/api/v1/workflows/workflow-installations" ->
                """[{"id":"flow","workflowTemplateId":"template","status":"${if (paused) "paused" else "active"}"}]"""
            "/api/v1/workflows/workflow-installations/flow/runs" -> if (ran)
                """[{"status":"running","createdAt":"2026-12-18T09:30:00Z"}]""" else "[]"
            "/api/v1/workflows/workflow-installations/flow/run" -> {
                check(!paused && options["method"] == "POST")
                ran = true
                "{}"
            }
            "/api/v1/workflows/workflow-installations/flow" -> {
                check(options["method"] == "PATCH")
                paused = body?.getString("status") == "paused"
                "{}"
            }
            "/api/v1/messaging/channels" -> if (direct != null) "[$room]" else {
                val assistant = JSONObject("""{"agentId":"bb33ab88-5820-40c4-af80-feec2dcb94a8",
                    "principalUserId":"a3fe7b07-6d82-4343-8b54-95a68a4b9f9b",
                    "displayName":"Morgan’s assistant","mentionName":"Morgan PA"}""")
                JSONArray().put(JSONObject(room).put("personalAssistantPresences", JSONArray().put(assistant))).toString()
            }
            "/api/v1/messaging/channels/room" -> """{"channel":$room,"viewerIsMember":true}"""
            "/api/v1/agents" -> """[{"id":"studio","displayName":"Studio agent","channelIds":["room"]}]"""
            "/api/v1/executors/executor-availability" -> {
                val check = requireNotNull(body)
                val operations = check.getJSONArray("operationKeys")
                """{"candidates":[{"scopeKind":"project","handle":"test-machine","operationKeys":$operations}]}"""
            }
            "/api/v1/executors/threads/proof/executor-runs" -> {
                val request = requireNotNull(body)
                check(request.getString("agentId") == "studio" && request.getString("candidateHandle") == "test-machine")
                check(request.cardStrings("operationKeys") == listOf("file.list"))
                messages.add(JSONObject("""{"id":"run","role":"assistant","content":"Computer run received",
                    "createdAt":"2026-12-18T12:00:00Z","author":{"displayName":"Studio agent"}}"""))
                "{}"
            }
            "/api/v1/integrations/kelpie/devices" ->
                """[{"id":"desk","label":"Studio Mac","status":"ready","platform":"macos"}]"""
            "/api/v1/integrations/kelpie/jobs" -> """[{"id":"activity","deviceId":"desk","operation":"open",
                "state":"${if (stopped) "cancelled" else "progress"}"}]"""
            "/api/v1/integrations/kelpie/jobs/activity" -> {
                check(options["method"] == "DELETE")
                stopped = true
                "{}"
            }
            "/api/v1/tasks/projects" -> if (guest) """[{"id":"press","name":"Press"}]""" else "[]"
            "/api/v1/messaging/favorites",
            "/api/v1/messaging/channels/locked" -> "[]"
            "/api/v1/identity/users", "/api/v1/messaging/channels/room/members" ->
                """[{"id":"me","displayName":"Jamie"},{"id":"alex","displayName":"Alex Morgan","guest":true}]"""
            "/api/v1/agents/threads/proof/conversation" -> if (direct == null) throw PageFailure("HTTP_404")
            else """{"id":"proof","channel":{"id":"${if (direct == "other") "elsewhere" else "room"}"},
                "title":"Press updates","agentId":"studio","isGeneral":false,"source":null}"""
            "/api/v1/agents/threads/proof/sources" -> "[]"
            "/api/v1/workflows/agents/studio/triggers" -> """[
                {"id":"job","targetThreadId":"proof","name":"Press check","status":"active","type":"scheduled"},
                {"id":"elsewhere","targetThreadId":"other","name":"Other meeting","status":"active"}]"""
            "/api/v1/workflows/agents/studio/triggers/done" -> """[
                {"trigger":{"id":"previous","targetThreadId":"proof","name":"First proof","done":true}}]"""
            "/api/v1/tasks/threads/proof/ticket-work" -> when {
                android.net.Uri.parse(path).getQueryParameter("channelId") != "room" || ticketGate == "mismatch" -> throw PageFailure("HTTP_404")
                ticketGate == "unavailable" -> throw PageFailure("HTTP_503")
                ticketGate == "readOnly" -> """{"taskId":"print","projectId":"studio","taskTitle":"Final proof","viewerCanPost":false,"messageOutcome":"wakes"}"""
                else -> "null"
            }
            "/api/v1/messaging/personal-assistant",
            "/api/v1/messaging/threads/proof/thinking", "/api/v1/messaging/threads/proof/document-streams" -> "{}"
            "/api/v1/messaging/threads/proof/runs/run/thinking" -> """{"run":{"status":"failed"},"entries":[
                {"id":"first","kind":"status","content":"Checked the print queue."},
                {"id":"second","kind":"tool","content":"Opened the approved proof."}]}"""
            "/api/v1/workflows/secrets" -> {
                val request = requireNotNull(body)
                check(request.text("name") == "SERVICE_SECRET" && request.text("scopeType") == "personal")
                check(request.text("value") == "fixture".repeat(3))
                savedToVault = true
                JSONObject().put("name", request.text("name")).toString()
            }
            "/api/v1/messaging/threads/proof/messages/one" -> JSONObject().put("message", parent).toString()
            "/api/v1/messaging/threads/proof/messages" -> if (body == null) {
                if (clients.fault == "reconnect") delay(4600)
                JSONArray(if (path.contains("rootMessageId=one")) replies else project.messages.ifEmpty { messages }).toString()
            } else {
                check(!body.toString().contains("fixture".repeat(3)))
                if (body.text("content").contains("saved as SERVICE_SECRET")) check(savedToVault)
                if (body.text("content").startsWith("@Morgan PA")) {
                    val addressed = body.getJSONArray("agentMentions").getJSONObject(0)
                    check(addressed.getString("agentId") == "bb33ab88-5820-40c4-af80-feec2dcb94a8")
                    check(addressed.getString("principalUserId") == "a3fe7b07-6d82-4343-8b54-95a68a4b9f9b")
                }
                val message = JSONObject(body.toString()).put("id", body.getString("clientMessageId"))
                    .put("userId", "me").put("role", "user").put("attachmentCount", 0)
                    .put("author", JSONObject().put("id", "me").put("displayName", "Jamie"))
                    .put("createdAt", wireTime(java.util.Date()))
                val destination = if (body.text("rootMessageId") == "one") replies else messages
                if (destination.none { it.id == message.id }) destination.add(message)
                parent.put("replyCount", replies.size)
                JSONObject().put("message", message).toString()
            }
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
            else -> clients.response(path.substringBefore('?'), body)
        }
        return """{"data":$data}"""
    }
}
