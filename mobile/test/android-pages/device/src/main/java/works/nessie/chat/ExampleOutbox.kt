package works.nessie.chat

import java.util.Date
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** Two prepared emails. The first goes from an address this person does not answer on.
 * `outboxSave` loses the answer of the first save after committing it. */
internal class ExampleOutbox(private val fault: String?) {
    private val first = "a0000000-0000-4000-8000-000000000001"
    private val items = listOf(first to "Alex Morgan", "a0000000-0000-4000-8000-000000000002" to "Sam Lee").map { (id, name) ->
        JSONObject("""{"id":"$id","revision":1,"contentVersion":1,"channel":"email","status":"to_review","canChange":true,
            "canSend":true,"endpointId":"${if (id == first) "colleague" else "studio"}",
            "from":"${if (id == first) "robin@example.invalid" else "studio@example.invalid"}","requestId":"proofs",
            "requestTitle":"Spring proofs","agent":{"id":"studio","name":"Studio agent"},"trackingAllowed":true,
            "recipient":{"name":"$name","seed":"$name","address":"${name.substringBefore(' ').lowercase()}@example.invalid"},
            "reason":"The proof was approved but the paper is not chosen yet.",
            "findings":[{"text":"Two earlier runs used recycled stock."}],
            "evidence":[{"id":"brief","label":"Print brief","detail":"Studio","href":"/documents/shared/brief"}]}""")
            .put("message", letter(name)).put("agentMessage", letter(name))
    }
    private val versions = mutableListOf<JSONObject>()
    private val keys = mutableMapOf<String, Int>()
    private var loses = fault == "outboxSave"

    // The device's ICU regex engine differs from the JDK that runs the unit tests.
    init { check(outreachPictures("[" + OutreachMarkup.picture(first, "Proof") + "](<https://example.invalid>)").size == 1) }

    private fun letter(name: String) = JSONObject().put("subject", "Paper for the spring run").put("trackOpens", true)
        .put("body", "Hello ${name.substringBefore(' ')},\n\nthank you for approving the proof. Before we print we need **one decision** " +
            "from you: the paper.\n\n- Recycled matt, 120 g, as in the last two runs\n- Coated silk, 135 g, with stronger colours\n\n" +
            "The recycled stock is on our shelf, so the run could start on Monday. The silk takes three working days to arrive " +
            "and moves the delivery to the end of the week.\n\nWe would choose the recycled stock again, because the invitation " +
            "is mostly text and the colours in the photograph stay calm on it. If the photograph matters more to you, " +
            "the silk is worth the wait.\n\nA short answer to this email is enough. We will then send the final schedule and " +
            "reserve the press.\n\nBest regards")

    fun response(path: String, method: String?, body: JSONObject?): String? {
        val route = path.substringBefore('?')
        if (route == "$clientMarketingApi/email-signature/catalog") return """{"canChoose":true,"signatureId":"warm",
            "templates":[{"id":"warm","name":"Studio","bodyMarkdown":"**{FULL_NAME}**\nMaple Studio\n{EMAIL}\n{PHONE}","design":{}},
            {"id":"short","name":"Short","bodyMarkdown":"{FULL_NAME}, Maple Studio","design":{}}]}"""
        if (route == "$clientMarketingApi/email-signature") return """{"template":{}}"""
        if (route == "$clientMarketingApi/email-signature/values/me") return """{"values":{"PHONE":"+44 20 7946 0018"}}"""
        if (route.startsWith("/api/v1/identity/accounts/") && route.endsWith("/signature")) return """{"enabled":true,"canManage":true}"""
        if (route == "$clientMarketingApi/email-media/check") return """{"documents":[],"refusals":[]}"""
        if (route == "$clientMarketingApi/email-media/link-preview") throw PageFailure("HTTP_422")
        if (!route.startsWith(outboxApi)) return null
        val waiting = items.count { it.text("status") == "to_review" }
        return when (route.removePrefix(outboxApi)) {
            "/email-senders" -> """{"senders":[
                {"id":"studio","address":"studio@example.invalid","label":"Studio","privateMailbox":false,"signatureAccountId":"mailbox:studio"},
                {"id":"own","address":"jamie@example.invalid","label":"Jamie","privateMailbox":true,"signatureAccountId":"mailbox:own"}]}"""
            "/summary" -> """{"counts":{"to_review":$waiting},"requests":[{"id":"proofs","label":"Spring proofs"}]}"""
            "/requests/proofs" -> """{"counts":{"to_review":$waiting}}"""
            "/items" -> JSONObject().put("items", JSONArray(items.filter { it.text("status") == "to_review" })).toString()
            else -> answer(route.removePrefix("$outboxApi/items/").split('/'), method, body)
        }
    }

    private fun answer(parts: List<String>, method: String?, body: JSONObject?): String {
        val item = items.find { it.id == parts[0] } ?: throw PageFailure("HTTP_404")
        if (parts.getOrNull(1) == "versions") {
            val number = parts.getOrNull(2)?.toInt() ?: return JSONObject().put("versions", JSONArray(versions)).toString()
            return versions.first { it.getInt("version") == number }.toString()
        }
        if (body == null) return item.toString()
        if (parts.getOrNull(1) == "seen") {
            item.put("seen", true)
            return JSONObject().put("id", item.id).put("seen", true).put("contentVersion", item.getInt("contentVersion")).toString()
        }
        val key = body.text("idempotencyKey")
        if (key.isNotEmpty() && keys[key] == item.getInt("revision")) return item.toString()
        if (body.getInt("expectedRevision") != item.getInt("revision")) {
            throw PageFailure("HTTP_409", JSONObject().put("code", "OUTBOX_REVISION_CONFLICT"))
        }
        item.put("revision", item.getInt("revision") + 1)
        if (method == "PATCH") {
            save(item, body.getJSONObject("message"))
            keys[key] = item.getInt("revision")
            if (loses) { loses = false; throw PageFailure("HTTP_503") }
            return item.toString()
        }
        when (parts[1]) {
            "send" -> item.put("status", "sent").put("sent", JSONObject().put("conversationId", "client"))
            "schedule" -> item.put("status", "scheduled")
                .put("scheduled", JSONObject().put("at", body.getString("sendAt")).put("by", "Jamie"))
            "send-back" -> item.put("status", "with_agent").put("sentBack", JSONObject().put("note", body.getString("note")))
            "skip" -> item.put("status", "skipped")
            "restore", "unschedule" -> item.put("status", "to_review")
        }
        return item.toString()
    }

    /** What the server does to the words it is given. */
    private fun save(item: JSONObject, words: JSONObject) {
        val addresses = listOf("to", "cc").map { words.text(it) }.filter(String::isNotEmpty).flatMap { it.split(',') }
        if (addresses.any { '@' !in it }) throw PageFailure("HTTP_422", JSONObject().put("code", "OUTBOX_RECIPIENTS_INVALID"))
        val kept = JSONObject(words.toString()).put("subject", words.getString("subject").trim())
        if (kept.text("cc").isEmpty()) kept.remove("cc")
        val sender = kept.text("senderEndpointId").ifEmpty { item.text("endpointId") }
        item.put("endpointId", sender).put("message", kept).put("contentVersion", item.getInt("contentVersion") + 1)
        if (sender == "colleague") kept.remove("senderEndpointId")
        versions.add(0, JSONObject(kept.toString()).put("version", item.getInt("contentVersion"))
            .put("authorName", "Jamie").put("savedAt", wireTime(Date())).put("id", UUID.randomUUID().toString()))
    }
}
