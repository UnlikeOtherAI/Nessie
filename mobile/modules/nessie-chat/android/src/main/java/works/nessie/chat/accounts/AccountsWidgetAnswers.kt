package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Step 3: who answers, with Nessie's Support agent offered in one press while nobody drafts or replies. */
@Composable
internal fun AccountsWidgetAnswers(context: AccountsWidgetContext, agents: List<JSONObject>?, actions: PageActions) {
    fun label(key: String) = context.label(key)
    val support = context.widget.optJSONObject("supportAgent")
    NessieSection(title = label("web.answers.title")) {
        PageNote(label("web.answers.lead") + " " + label("web.answers.aiDisclosure"))
        val answering = agents?.any { it.text("mode") in listOf("auto", "draft") }
        if (!context.endpoint.optBoolean("canManageAgents") || answering != false) return@NessieSection
        NessieListRow(support?.text("name") ?: label("web.answers.support.name"),
            subtitle = label("web.answers.support.providedBy"))
        PageNote(label("web.answers.support.body"))
        val adding = actions.busy == "support"
        PageButton(label(if (adding) "web.answers.support.adding" else "web.answers.support.add"),
            actions.busy == null) {
            actions.submitRecovering("support", { error ->
                accountsRefusal(context.session, error, mapOf(
                    "AGENT_NAME_CONFLICT" to "web.answers.support.nameConflict",
                    "RESPONDER_EXISTS" to "web.answers.support.responderExists",
                ), "web.answers.support.error")
            }) {
                context.session.post("${context.path}/support", JSONObject())
                actions.refresh()
            }
        }
    }
}

/** The folders an agent answers visitors from: the whole of what a public run may read. */
@Composable
internal fun AccountsWidgetFolders(context: AccountsWidgetContext, actions: PageActions) {
    fun label(key: String) = context.label(key)
    val manage = context.endpoint.optBoolean("canManageAgents")
    val chosen = context.widget.rows("answerSources")
    val held = chosen.map { it.text("spaceId") }
    // The whole folder, so the draft can name it; the editor sends its id.
    fun save(folders: List<JSONObject>) = context.change("answerSources", JSONArray(folders))
    val candidates = if (!manage) null else readPage("${context.path}#folders", actions.version) {
        context.session.get("${context.path}/folder-candidates").rows("spaces")
    }
    NessieSection(title = label("web.answers.folders")) {
        if (chosen.isEmpty()) AccountsWarning(label("web.answers.foldersEmpty"))
        for (source in chosen) {
            val name = source.text("name")
            NessieListRow(name, leading = NessieRowLeading.Icon(NessieIconName.Folder))
            if (manage) PageButton(context.label("web.answers.removeFolder", "name" to name)) {
                save(chosen.filter { it.text("spaceId") != source.text("spaceId") })
            }
        }
        val spaces = candidates?.value
        val options = spaces.orEmpty().filter { it.text("spaceId") !in held }
        when {
            candidates?.failed == true -> AccountsWarning(label("web.answers.foldersError"), NessieTone.Danger)
            spaces != null && options.isEmpty() && chosen.isEmpty() ->
                PageNote(label("web.answers.noFolderCandidates"))
            options.isNotEmpty() -> ClientMarketingChoice(label("web.answers.addFolder"), "",
                listOf("" to label("web.answers.chooseFolder")) +
                    options.map { it.text("spaceId") to it.text("name") }) { picked ->
                options.firstOrNull { it.text("spaceId") == picked }?.let { save(chosen + it) }
            }
        }
        PageNote(label("web.answers.foldersHelp") + " " + label("web.answers.foldersWho"))
    }
}
