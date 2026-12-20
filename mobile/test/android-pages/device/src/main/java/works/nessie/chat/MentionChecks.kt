package works.nessie.chat

import org.json.JSONObject

/** These checks run on Android's actual org.json implementation. */
internal fun checkMentionDelivery() {
    val channel = JSONObject("""{"personalAssistantPresences":[
        {"agentId":"77824e8f-e2ae-4783-8b45-053b13d7ae4b","principalUserId":"611427d3-1af6-487c-a3f2-ce639a286855",
        "displayName":"Jamie's assistant","mentionName":"Jamie PA"}]}""")
    val assistant = mentionTargets(emptyList(), emptyList(), emptyList(), channel, "me", "Assistant").single()
    val people = listOf(MentionTarget("user", "a", "Sam"), MentionTarget("user", "b", "Sam Lee"))
    val body = JSONObject()
    addressMentions(body, "@Jamie PA, @Sam Lee! mail@example.invalid", listOf(assistant.pick()), people + assistant, "me")
    check(body.getJSONArray("agentMentions").getJSONObject(0).text("principalUserId") == assistant.principal)
    check(body.getJSONArray("channelMentionUserIds").toString() == """["b"]""")
    val missing = runCatching { addressMentions(JSONObject(), "@Jamie PA", listOf(assistant.pick()), people, "me") }
    check((missing.exceptionOrNull() as? PageFailure)?.code == "ASSISTANT_GONE")
    val duplicates = people + MentionTarget("user", "c", "Sam Lee")
    val ambiguous = runCatching { addressMentions(JSONObject(), "@Sam Lee", emptyList(), duplicates, "me") }
    check((ambiguous.exceptionOrNull() as? PageFailure)?.code == "AMBIGUOUS_PERSON")
    val selected = JSONObject()
    addressMentions(selected, "@Sam Lee", listOf(people.last().pick()), duplicates, "me")
    check(selected.getJSONArray("channelMentionUserIds").toString() == """["b"]""")
}
