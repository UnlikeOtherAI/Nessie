package works.nessie.chat

import org.json.JSONObject

/** The same command contract as the hosted data source, with no network or account. */
internal class ExampleAdmin {
    private var tab = "agents"
    private var filter = "shared"
    private var confirming = false
    private var deleted = false
    private var attempts = 0
    private val downloadFailed get() = attempts == 1
    private var detail = false
    private var saved: String? = null
    private var quiet = false
    private var starts = 1797854400000L
    private var revision = 1
    private var checklist = "Proofread"
    private var instructions = "Check punctuation."

    fun screen(path: String): JSONObject {
        if (path.endsWith("/mailbox")) {
            val screen = JSONObject("""{"title":"Studio assistant","items":[
                {"id":"thread","kind":"row","label":"Sample message","run":15}]}""")
            if (confirming) screen.put("sheet", JSONObject("""{"title":"Sample message","close":6,"items":[
                {"id":"from","kind":"row","label":"Alex Example","detail":"alex@example.test"},
                {"id":"body","kind":"mailBody","html":"<p>Review <b>the proof</b> for tomorrow.</p>",
                 "detail":"Remote images blocked","label":"Load images","value":""},
                {"id":"attachment","kind":"mailFile","mime":"application/pdf","sizeBytes":"2048",
                 "fileId":"526d9dbf-5650-4410-98a9-000000000003","label":"Proof.pdf"},
                {"id":"back","kind":"button","label":"Done","run":6}]}"""))
            return cardJson("path" to path, "revision" to revision, "screen" to screen)
        }
        if (path.contains("/todo-templates/")) {
            val items = org.json.JSONArray().put(cardJson("kind" to "row", "id" to "name", "label" to checklist,
                "detail" to instructions)).put(cardJson("kind" to "button", "id" to "edit", "label" to "Edit", "run" to 15))
            val screen = cardJson("title" to "Checklist", "items" to items)
            if (confirming) {
                val fields = org.json.JSONArray()
                    .put(cardJson("id" to "title", "kind" to "field", "label" to "Title", "value" to checklist,
                        "form" to "checklist", "run" to 17, "limit" to 120))
                    .put(cardJson("id" to "instructions", "kind" to "area", "label" to "Instructions",
                        "form" to "checklist", "run" to 17, "value" to instructions))
                    .put(cardJson("id" to "close", "kind" to "button", "label" to "Done", "run" to 6))
                screen.put("sheet", cardJson("title" to "Edit checklist", "items" to fields, "close" to 6))
            }
            return cardJson("path" to path, "revision" to revision, "screen" to screen)
        }
        if (path == "/admin/advanced/announcements") {
            val screen = JSONObject("""{"title":"Announcements","items":[
                {"id":"new","kind":"button","label":"New article","run":15}]}""")
            if (confirming) screen.put("sheet", JSONObject("""{"title":"New article","close":6,"items":[
                {"id":"header","kind":"field","form":"article","label":"Header","required":true,"value":"","limit":180},
                {"id":"body","kind":"area","form":"article","label":"Text","value":""},
                {"id":"image","kind":"newsImage","label":"Image file (optional)","detail":"PNG, JPEG, WebP or GIF",
                 "error":"Choose an image smaller than 5 MB."},
                {"id":"published","kind":"toggle","form":"article","value":"false","label":"Published for everyone"},
                {"id":"close","kind":"button","label":"Close","run":6}]}"""))
            return cardJson("path" to path, "revision" to revision, "screen" to screen)
        }
        if (path == "/admin/advanced/push") {
            val screen = JSONObject("""{"title":"Push credentials","items":[
                {"id":"open","kind":"row","label":"Apple (APNs)","run":15}]}""")
            if (confirming) screen.put("sheet", JSONObject("""{"title":"Apple (APNs)","close":6,"items":[
                {"id":"apns","kind":"pushUpload","label":"Signing key (.p8)","submit":"Save",
                 "progress":"Saving…","error":"Could not save.","run":16,
                 "words":{"file":"Choose a credential file.","keyId":"Key ID","teamId":"Team ID",
                  "topic":"Bundle ID","teamRequired":"Enter a team ID.","topicRequired":"Enter a bundle ID.",
                  "environment":"Environment","production":"Production","sandbox":"Sandbox"}},
                {"id":"cancel","kind":"button","label":"Cancel","run":6}]}"""))
            return cardJson("path" to path, "revision" to revision, "screen" to screen)
        }
        if (path == "/admin/advanced/browsers") {
            val screen = JSONObject("""{"title":"Cloud browsers","items":[
                {"id":"open","kind":"button","label":"Connect browser","run":15,"primary":true}]}""")
            if (confirming) screen.put("sheet", JSONObject("""{"title":"Connect browser","close":6,"items":[
                {"id":"browser","kind":"browserSetup","label":"API key","placeholder":"Test input only",
                 "projectLabel":"Project ID","project":"","requiredMessage":"Required","detail":"Use the proof project.",
                 "submit":"Connect","progress":"Checking…","error":"The project could not be verified.","run":16},
                {"id":"cancel","kind":"button","label":"Cancel","run":6}]}"""))
            return cardJson("path" to path, "revision" to revision, "screen" to screen)
        }
        if (path == "/admin/advanced/agent-templates") {
            val screen = JSONObject("""{"title":"Agent templates","items":[
                {"id":"upload","kind":"button","label":"Upload package","run":15,"primary":true},
                {"id":"desk","kind":"row","label":"Proofreader","detail":"Review a draft","avatar":true}]}""")
            if (confirming) screen.put("sheet", JSONObject("""{"title":"Upload package","close":6,"items":[
                {"id":"package","kind":"templateUpload","label":"Package file","detail":"Choose a ZIP file.",
                 "submit":"Upload","progress":"Uploading…","error":"Could not upload the package.","run":16},
                {"id":"cancel","kind":"button","label":"Cancel","run":6}]}"""))
            return cardJson("path" to path, "revision" to revision, "screen" to screen)
        }
        if (path == "/admin/personal/notifications") {
            val items = org.json.JSONArray()
                .put(cardJson("id" to "quiet", "kind" to "switchRow", "label" to "Quiet hours",
                    "checked" to quiet, "run" to 13))
            if (quiet) items.put(cardJson("id" to "start", "kind" to "clock", "label" to "Start",
                "value" to starts.toString(), "run" to 14))
            items.put(cardJson("id" to "safety", "kind" to "switchRow", "label" to "Safety",
                "checked" to true, "detail" to "Always on"))
            return cardJson("path" to path, "revision" to revision,
                "screen" to cardJson("title" to "Notifications", "items" to items))
        }
        if (path.startsWith("/admin/computers/")) {
            val viewer = if (path.substringBefore('?') == "/admin/computers/sessions") "catalog" else "detail"
            return cardJson("path" to path, "revision" to revision,
                "screen" to cardJson("title" to "Sessions", "sessionView" to viewer, "items" to org.json.JSONArray()))
        }
        val tabs = """{"kind":"tabs","id":"home","selected":"$tab","label":"Agents","choices":[
            {"id":"agents","label":"Agents","run":1},{"id":"sites","label":"Site agents","run":2}]}"""
        val filters = """{"kind":"chips","id":"scope","label":"Filter","selected":"$filter","choices":[
            {"id":"mine","label":"Mine","run":3},{"id":"shared","label":"Shared","run":4}]}"""
        val items = when {
            tab == "sites" && saved != null -> JSONObject().put("id", "saved").put("kind", "notice")
                .put("label", saved).put("tone", "success").toString()
            tab == "sites" -> """{"kind":"field","id":"name","label":"Name","form":"setup","required":true,"value":""},
                {"kind":"toggle","id":"conversation","label":"Conversations","form":"setup","value":"false"},
                {"kind":"area","id":"instructions","label":"Instructions","form":"setup","value":""},
                {"kind":"submit","id":"save","label":"Save setup","primary":true,"form":"setup","run":8}"""
            detail -> """{"kind":"message","id":"agent","label":"Studio assistant","meta":"12:15",
                "value":"The illustrations are ready.","copy":"Copy"},
                {"kind":"dateTime","id":"starts","form":"plan","label":"Starts","value":"1797854400000"},
                {"kind":"time","id":"until","form":"plan","label":"End time","value":"1797858000000"},
                {"kind":"submit","id":"schedule","label":"Add schedule","form":"plan","run":12},
                {"kind":"button","id":"return","label":"Back to agents","run":10}"""
            filter == "mine" -> """$filters,{"id":"private","kind":"row","label":"Editor","detail":"Private"}"""
            deleted -> """$filters,{"id":"empty","kind":"empty","label":"No shared agents"}"""
            else -> """$filters,{"kind":"row","id":"description",
                "label":"Agents that work in shared channels, built and run by your team."},
                {"id":"proof","kind":"row","label":"Studio assistant","avatar":true,"run":9,
                "detail":"Illustrator · Active · Owned by Jo Smith","choices":[
                {"id":"delete","label":"Delete Studio assistant","danger":true,"run":5}]}"""
        }
        val failure = if (attempts > 1) """{"kind":"notice","id":"started",
            "label":"Before deleting the agent, check that you can open the saved ZIP file."},""" else if (!downloadFailed) "" else """{"kind":"notice","id":"failed","tone":"danger",
            "label":"Couldn’t download the ZIP. Nothing has been deleted. Try again before deleting if you want to keep the documents."},"""
        val downloadLabel = if (attempts > 1) "Download again" else if (downloadFailed) "Try download again" else "Download documents (ZIP)"
        val sheet = if (!confirming) "" else ""","sheet":{"title":"Delete Studio assistant?","close":6,"items":[
            {"kind":"notice","id":"warning","tone":"warning","label":"This can’t be undone. The document folders and files for Studio assistant will be deleted. The agent will leave every channel, its triggers will be deleted and its current work will stop. Past messages and references will show “Retired Agent”."},
            {"kind":"button","id":"download","label":"$downloadLabel","run":11},$failure
            {"kind":"button","id":"confirm","danger":true,"primary":true,"label":"Delete agent","run":7},
            {"kind":"button","id":"cancel","label":"Cancel","run":6}]}"""
        val screen = JSONObject("""{"title":"Agents","items":[$tabs,$items]$sheet}""")
        return JSONObject().put("path", path).put("revision", revision).put("screen", screen)
    }

    fun respond(event: String) {
        if (event.substringBefore(':') != revision.toString()) return
        val command = event.substringAfter(':')
        when (command.substringBefore(':')) {
            "1" -> tab = "agents"
            "2" -> tab = "sites"
            "3" -> filter = "mine"
            "4" -> filter = "shared"
            "5" -> { confirming = true; attempts = 0 }
            "9" -> detail = true
            "10" -> detail = false
            "11" -> attempts++
            "15" -> confirming = true
            "16" -> confirming = false
            "17" -> {
                val values = JSONObject(command.substringAfter(':'))
                checklist = values.getString("title")
                instructions = values.getString("instructions")
            }
            "13" -> quiet = !quiet
            "14" -> if (quiet) starts = command.substringAfter(':').toLong()
            "6" -> confirming = false
            "12" -> {
                val values = JSONObject(command.substringAfter(':'))
                saved = values.getString("starts") + " · " + values.getString("until")
                tab = "sites"
            }
            "8" -> {
                val values = JSONObject(command.substringAfter(':'))
                saved = values.getString("name") + " · " + values.getString("conversation") + " · " +
                    values.getString("instructions")
            }
            "7" -> if (confirming) { confirming = false; deleted = true }
        }
        revision++
    }
}
