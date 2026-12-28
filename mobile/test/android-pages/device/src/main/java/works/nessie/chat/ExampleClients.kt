package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/** The first client reply deliberately loses its response after committing. */
internal class ExampleClients(private val server: android.content.SharedPreferences, val fault: String? = null) {
    private var transcriptReads = 0
    private var mailReads = 0
    private var settingsRevision = 1
    private var translationTier = "low"
    private var translationEnabled = true
    private var failedSetting: JSONObject? = null
    private val unreadThreads = mutableSetOf("thread", "second")
    private var flagged = false
    private var moved = false
    private val mailbox = "/api/v1/comms/mail/accounts/mailbox/box"
    private val conversation = JSONObject("""{"id":"client","revision":3,"sendFenceRevision":2,"state":"open",
        "customerLabel":"Rowan Studio","topic":"Colour proof","provider":"email",
        "permissions":{"canReply":true,"canNote":true},"streams":[{"id":"stream","endpointId":"box","provider":"email",
        "customerDisplayName":"Alex Morgan","outboxReplyAnchorId":"incoming","replyWindow":{"state":"open"}}]}""")
    private val messages = JSONArray("""[{"id":"incoming","conversationId":"client","kind":"inbound","body":"Can we approve this today?",
        "streamId":"stream","senderLabel":"Alex Morgan","occurredAt":"2026-12-18T12:00:00Z"}]""")
    init {
        if (fault == "conflict") conversation.getJSONObject("permissions").put("canClaim", true)
        // Exercise the device's ICU regex engine, which differs from the JDK.
        check(resolveSignature("{FULL_NAME}\n{PHONE}", mapOf("FULL_NAME" to "Alex")) == "Alex")
        server.getString("reply", null)?.let { messages.put(JSONObject(it)) }
    }
    private var held = server.getBoolean("held", false)
    private var sendAfter = server.getString("sendAfter", "").orEmpty()

    private val reports = listOf(2, 150).mapIndexed { index, days ->
        val sentAt = wireTime(Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, -days) }.time)
        JSONObject("""{"id":"f80e33d5-ee48-40f7-8759-da97beac113$index","name":"${if (index == 0) "Spring report" else "Launch"}",
            "sentAt":"$sentAt","status":"sent","counts":{"recipients":100,"sent":100,"bounced":20,
            "opened":${40 - 20 * index},"clicked":20,"unsubscribedAll":3,"unsubscribedList":5}}""")
    }

    fun response(path: String, body: JSONObject?): String = when (path) {
        clientsAccountsApi -> """{"endpoints":[{"id":"web","label":"Website chat","provider":"web",
            "status":"active","canRead":true,"canManage":true}]}"""
        "$clientMarketingApi/website-chat/web" -> """{"id":"web","revision":1,"label":"Website chat",
            "appearance":{"title":"Ask the studio","welcome":"How can we help?","label":"Chat",
                "accent":"#155E64","position":"bottom-right","theme":"auto","size":"medium",
                "shape":"pill","icon":{"name":"chat","kind":"icon"},"language":"auto",
                "localization":{"fallbackLanguage":"en-GB","translations":{"de":{"title":"Druckstudio"},
                "en-GB":{"title":"Print studio","placeholder":"Ask a question"}}}},
            "intake":{"name":"optional","email":"required","consent":{"required":true,"text":"I agree"}},
            "limits":{}}"""
        "$clientMarketingApi/contact-forms/press" -> """{"id":"press","name":"Press","title":"Request a proof",
            "style":"classic","description":"Tell us about your print job","buttonLabel":"Request proof",
            "language":"en-GB","fields":[{"tag":"EMAIL","kind":"email","label":"Email","required":true},
            {"tag":"CHOICE","kind":"radio","label":"Size","options":[{"label":"A4","value":"a4"},
            {"label":"A3","value":"a3"}]},{"tag":"TICK","kind":"checkbox","label":"Colour"}]}"""
        "$newsletterApi/settings" -> """{"challenge":null,"postalAddress":"Studio"}"""
        "$newsletterApi/senders" -> """{"senders":[]}"""
        "$newsletterApi/forms/properties" -> """{"properties":[]}"""
        "$clientMarketingApi/contact-lists" -> """{"lists":[]}"""
        "$newsletterApi/campaigns/press" -> """{"id":"press","subject":"Studio news","status":"sent",
            "previewText":"This month","content":{"content":[]}}"""
        "$newsletterApi/campaigns" -> JSONObject().put("campaigns", JSONArray(reports)).toString()
        in reports.map { "$newsletterApi/campaigns/${it.id}" } -> reports.first { path.endsWith(it.id) }.toString()
        in reports.map { "$newsletterApi/campaigns/${it.id}/report" } -> """{"links":[]}"""
        "/api/v1/comms/mail/accounts" -> if (fault == "mail" && mailReads++ == 0) throw PageFailure("HTTP_503")
            else """[{"id":"box","source":"mailbox","label":"Print desk",
            "address":"desk@example.invalid","scope":"personal","status":"active","canRead":true,"canSend":true,"canCompose":true}]"""
        "/api/v1/comms/mail/accounts/summary" ->
            """{"accounts":[{"source":"mailbox","accountId":"box","unreadCount":${unreadThreads.size}}]}"""
        "/api/v1/comms/mail/inbox/threads", "$mailbox/threads" ->
            if (moved) """{"items":[]}""" else """{"items":[{"id":"thread","subject":"Colour proof",
            "from":"Alex Morgan","snippet":"Please see the proof.","receivedAt":"2026-12-18T12:00:00Z",
            "accountRef":{"source":"mailbox","accountId":"box"},
            "unread":${"thread" in unreadThreads},"flagged":$flagged},
            {"id":"second","subject":"Production notes","from":"Print desk","receivedAt":"2026-12-18T12:30:00Z",
            "accountRef":{"source":"mailbox","accountId":"box"},
            "unread":${"second" in unreadThreads},"flagged":$flagged}]}"""
        "$mailbox/folders" -> """{"folders":[{"id":"approved","name":"Approved proofs","selectable":true}]}"""
        "$mailbox/threads/organise" -> {
            val request = requireNotNull(body)
            check(request.cardStrings("threadIds").toSet() == setOf("thread", "second"))
            when (request.getString("action")) {
                "mark_read" -> unreadThreads.clear()
                "mark_unread" -> unreadThreads.addAll(request.cardStrings("threadIds"))
                "flag" -> flagged = true
                "unflag" -> flagged = false
                "move" -> { check(request.getString("targetFolder") == "approved"); moved = true }
                "archive", "trash" -> moved = true
                else -> error("Unexpected fixture operation")
            }
            "{}"
        }
        "$mailbox/threads/thread" -> """{"subject":"Colour proof","messages":[{"id":"m1","from":"Alex <alex@example.invalid>",
            "subject":"Colour proof","to":["desk@example.invalid"],"receivedAt":"2026-12-18T12:00:00Z",
            "bodyFormat":"html","blockedRemoteContent":true,
            "body":"<html><head><style>p{color:red}</style></head><body><h2>Studio</h2><p>Please see the proof.</p><a href='https://example.invalid/proof'>Open proof</a><img src='https://example.invalid/tracker'></body></html>",
            "attachments":[{"filename":"proof.pdf"}]}]}"""
        "$mailbox/threads/thread/read" -> {
            check(requireNotNull(body).cardStrings("messageIds") == listOf("m1"))
            if (fault == "markRead") throw PageFailure("HTTP_403", JSONObject().put("code", "ORIGIN_FORBIDDEN"))
            unreadThreads.remove("thread")
            """{"markedRead":true}"""
        }
        "$mailbox/threads/thread/messages/m1/attachments/0/save-to-docs" -> {
            if (body?.optBoolean("confirmSharedSpace") != true) throw PageFailure("HTTP_409",
                JSONObject().put("code", "CONFIRM_SHARED_SPACE_REQUIRED"))
            """{"title":"proof.pdf"}"""
        }
        "$mailbox/send" -> {
            requireNotNull(body)
            require(body.optJSONArray("to")?.length() == 1)
            if (body.has("forwardedAttachments") && body.getJSONArray("forwardedAttachments").length() > 0)
                check(body.rows("forwardedAttachments").first().text("messageId") == "m1")
            if (!held) {
                held = true
                sendAfter = wireTime(java.util.Date(System.currentTimeMillis() + 15_000))
                check(server.edit().putBoolean("held", true).putString("sendAfter", sendAfter)
                    .putString("sendKey", body.getString("idempotencyKey")).commit())
            } else check(body.getString("idempotencyKey") == server.getString("sendKey", null))
            """{"status":"held","actionId":"held","sendAfter":"$sendAfter"}"""
        }
        "/api/v1/comms/mail/send-actions/held" -> """{"id":"held","source":"mailbox","connectionId":"box",
            "state":"${if (held) "held" else "undone"}","sendAfter":"$sendAfter"}"""
        "/api/v1/comms/mail/send-actions/held/undo" -> {
            check(server.edit().remove("held").remove("sendAfter").remove("sendKey").commit())
            held = false
            "{}"
        }
        "/api/v1/knowledge/spaces" -> """[{"id":"shared","name":"Studio","teamId":"team","canWrite":true,"visibility":"team"}]"""
        "/api/v1/knowledge/spaces/shared/page-summaries" -> """[{"id":"brief","title":"Print brief","kind":"document"}]"""
        "/api/v1/knowledge/search" -> """[{"page":{"id":"brief","title":"Print brief","status":"published",
            "spaceId":"shared","kind":"document","publishedVersion":{"body":"The proof has been approved."}}}]"""
        "/api/v1/knowledge/pages/brief" -> """{"id":"brief","spaceId":"shared","status":"published","kind":"document",
            "labels":["comms-saved-reply"],"publishedVersion":{"body":"The proof has been approved."}}"""
        "/api/v1/comms/contacts/search" -> """{"contacts":[{"email":"alex@example.invalid","label":"Alex Morgan"}]}"""
        CLIENT_ENDPOINTS -> """{"endpoints":[{"id":"box","canReply":true,"label":"Print desk","provider":"email"},
            {"id":"mobile","canReply":true,"label":"Studio SMS","provider":"sms"}]}"""
        "/api/v1/comms/sms/conversations" -> {
            require(body?.text("endpointId") == "mobile" && !body.has("attachmentIds") && !body.has("subject"))
            throw PageFailure("HTTP_402", JSONObject().put("code", "BILLING_SMS_INSUFFICIENT_CREDITS"))
        }
        "/api/v1/billing-platform/billing/capability" -> """{"canManageBilling":false}"""
        "/api/v1/billing-platform/billing/credits/funding-request" -> """{"delivered":true}"""
        // The reply agent's thread stands among the emails. An email without its conversation stays hidden.
        "$CLIENT_CONVERSATIONS/client/sender" -> JSONObject().put("messages", JSONArray(messages.toString())
                .put(JSONObject("""{"id":"orphan","conversationId":"gone","kind":"inbound",
                    "body":"This email must not appear.","occurredAt":"2026-12-18T12:05:00Z"}""")))
            .put("sources", JSONArray().put(conversation)).put("emailCount", 1)
            .put("activities", JSONArray("""[{"threadId":"proof","channelId":"room"}]"""))
            .put("replyTargets", JSONArray("""[{"agent":{"name":"Robin"},"endpointId":"box"}]""")).toString()
        "$CLIENT_CONVERSATIONS/client/sender/request" -> {
            val request = requireNotNull(body)
            val previous = server.getString("senderReceipt", null)
            if (previous == null) {
                check(server.edit().putString("senderReceipt", request.toString()).commit())
                throw PageFailure("HTTP_503")
            }
            require(JSONObject(previous).getString("clientMessageId") == request.getString("clientMessageId"))
            require(JSONObject(previous).getString("content") == request.getString("content"))
            require(JSONObject(previous).getJSONObject("selection").toString() == request.getJSONObject("selection").toString())
            check(server.edit().remove("senderReceipt").commit())
            "{}"
        }
        "$CLIENT_CONVERSATIONS/client/claim" -> {
            check(fault == "conflict" && requireNotNull(body).getInt("expectedRevision") == 3)
            conversation.put("assignedUserId", "alex").put("assignedUserLabel", "Alex").put("revision", 4)
            conversation.getJSONObject("permissions").put("canClaim", false)
            throw PageFailure("HTTP_409")
        }
        "$CLIENTS_API/translation/settings" -> {
            if (body != null) {
                check(body.getInt("expectedRevision") == settingsRevision)
                if (failedSetting == null && fault == "settings") {
                    failedSetting = body
                    throw PageFailure("HTTP_503")
                }
                failedSetting?.let { check(it.toString() == body.toString()) }
                failedSetting = null
                settingsRevision++
                translationEnabled = body.getBoolean("enabled")
                translationTier = body.getString("modelTier")
            }
            """{"revision":$settingsRevision,"canManage":true,"modelTier":"$translationTier","enabled":$translationEnabled,
                "availableTiers":[{"tier":"low","displayName":"Swift"},{"tier":"high","displayName":"Precise"}]}"""
        }
        CLIENT_CONVERSATIONS -> JSONObject().put("conversations", JSONArray().put(conversation)).toString()
        "$CLIENT_CONVERSATIONS/client" -> {
            if (++transcriptReads > 1 && fault == "revoked") throw PageFailure("HTTP_403")
            if (fault == "activityInbox" && transcriptReads == 2) {
                messages.put(JSONObject().put("id", "inbound2").put("kind", "inbound").put("conversationId", "client")
                    .put("authorLabel", "Casey").put("body", "The green proof looks right.").put("occurredAt", "2026-12-18T11:00:00Z"))
            }
            if (fault == "activityInbox" && transcriptReads >= 3) throw PageFailure("HTTP_403")
            if (transcriptReads == 2 && fault == "temporary") throw PageFailure("HTTP_503")
            JSONObject().put("conversation", conversation).put("messages", messages).toString()
        }
        "$CLIENT_CONVERSATIONS/client/seen", "$CLIENT_CONVERSATIONS/client/tickets",
        "$CLIENT_CONVERSATIONS/client/records", "$CLIENT_CONVERSATIONS/client/service-requests",
        "$CLIENT_CONVERSATIONS/client/crm-suggestions" -> "{}"
        "$CLIENT_CONVERSATIONS/client/replies" -> {
            val key = requireNotNull(body).getString("idempotencyKey")
            val pending = server.getString("pending", null)
            if (pending == null) {
                val reply = JSONObject().put("id", "reply").put("kind", "outbound").put("conversationId", "client").put("authorLabel", "Jamie")
                    .put("body", body.getString("body")).put("deliveryState", "sent")
                check(server.edit().putString("pending", key).putString("reply", reply.toString()).commit())
                messages.put(reply)
                throw PageFailure("HTTP_503")
            }
            require(key == pending)
            check(server.edit().remove("pending").commit())
            """{"messageId":"reply","deliveryState":"sent"}"""
        }
        "/api/v1/comms/outreach/templates" -> """{"templates":[{"name":"Follow up","defaultLanguage":"en",
            "variants":[{"channel":"email","language":"en","revision":1,"body":"Hi {{first_name}}, your order {{order_id}} is ready."}]}]}"""
        "/api/v1/comms/providers" -> """{"providers":[{"provider":"google","available":true}]}"""
        "/api/v1/comms/calendars", "/api/v1/workflows/settings/scoped" -> "{}"
        "/api/v1/identity/team/members" -> """{"items":[{"userId":"alex","email":"alex@example.invalid"}]}"""
        "/api/v1/comms/calendar/meetings" -> throw PageFailure("HTTP_409", JSONObject(
            """{"code":"CALENDAR_NOT_WRITABLE","details":{"reason":"not_connected"}}"""))
        "/api/v1/comms/calendars/mine/events" -> {
            val payload = requireNotNull(body)
            check(!payload.getBoolean("everyone") && !payload.getBoolean("away") && payload.getJSONArray("attendees").length() == 0)
            "{}"
        }
        "/api/v1/comms/calendar/team-week" -> {
            val start = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 14); set(Calendar.MINUTE, 0) }
            val from = wireTime(start.time)
            start.add(Calendar.HOUR_OF_DAY, 1)
            val roster = """[{"userId":"me","self":true},{"userId":"alex","label":"Alex Morgan","workingHours":{"timeZone":"Europe/Prague",
                "days":{"sat":{"start":"09:00","end":"17:00"}}}},
                {"userId":"sam","label":"Sam Lee"}]"""
            """{"roster":$roster,"people":$roster,"calendars":[{"id":"calendar","name":"Studio","events":[{"id":"review","title":"Proof review",
                "start":"$from","end":"${wireTime(start.time)}","location":"Print desk","online":true,"guests":["alex@example.invalid"],
                "guestReplies":["accepted"],"moreGuests":2}]},{"id":"work","kind":"team","name":"Press","canChange":true},
                {"id":"mine","kind":"person","name":"Personal","canChange":true}]}"""
        }
        else -> throw PageFailure("HTTP_404")
    }
}
