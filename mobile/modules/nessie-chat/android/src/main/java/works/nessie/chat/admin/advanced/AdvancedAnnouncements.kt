package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADVANCED_ANNOUNCEMENTS = "/api/v1/billing-platform/platform/announcements"

/** What everyone using this Nessie is told: the strip above the app and the articles in News. */
@Composable
internal fun AdvancedAnnouncementsScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    var tab by remember {
        mutableStateOf(if (session.query["tab"] == "news" || "article" in session.query) "news" else "strip")
    }
    AdminScreen(session.page, session.adminText("announcements.title"), onRefresh = { actions.refresh() }) {
        NessieTabStrip(
            tab, { tab = it },
            listOf(
                NessieTab("strip", session.adminText("announcements.stripTab")),
                NessieTab("news", session.adminText("announcements.newsTab")),
            ),
        )
        AdvancedRead(
            session, "announcements", session.adminText("announcements.loadFailed"), version = actions.version,
            load = { session.get(ADVANCED_ANNOUNCEMENTS) },
        ) { found ->
            if (tab == "news") News(session, actions, found.rows("articles"))
            else Strip(session, found.obj("banner")) { actions.refresh() }
        }
    }
}

private data class AdvancedStripDraft(val text: String, val link: String, val active: Boolean)

/** The message above the app. It saves as it changes, and is never saved empty. */
@Composable
private fun Strip(session: AdminSession, banner: JSONObject, changed: () -> Unit) {
    val autosave = rememberAdvancedAutosave()
    var draft by remember {
        mutableStateOf(
            AdvancedStripDraft(banner.text("text"), banner.text("linkUrl"), banner.optBoolean("active")),
        )
    }
    var touched by remember { mutableStateOf(false) }
    val missing = touched && draft.text.isBlank()
    fun change(next: AdvancedStripDraft, now: Boolean) {
        if (next == draft) return
        draft = next
        touched = true
        if (next.text.isBlank()) return autosave.forget()
        val body = JSONObject().put("text", next.text.trim()).put("active", next.active)
            .put("linkUrl", next.link.trim().ifEmpty { JSONObject.NULL })
        autosave.save(now, { autosave.refusal = session.adminText("announcements.stripSaveFailed") }) {
            session.put("$ADVANCED_ANNOUNCEMENTS/banner", body)
            changed()
        }
    }
    AdvancedText(session.adminText("announcements.stripDescription"))
    AdvancedLongInput(
        session.adminText("announcements.stripText"), draft.text, { change(draft.copy(text = it.take(240)), false) },
        required = true, error = if (missing) session.adminText("announcements.stripTextRequired") else null,
        lines = 2,
    )
    AdvancedInput(
        session.adminText("announcements.linkOptional"), draft.link, { change(draft.copy(link = it), false) },
        help = session.adminText("announcements.linkHelp"), code = true,
    )
    NessieSection {
        NessieSwitchRow(
            session.adminText("announcements.showEveryone"), draft.active, { active ->
                touched = true
                if (draft.text.isNotBlank()) change(draft.copy(active = active), true)
            },
        )
    }
    AdvancedSaveLine(autosave)
}

/** The articles, published ones and drafts. An article opens where it is edited. */
@Composable
private fun News(session: AdminSession, actions: AdvancedActions, articles: List<JSONObject>) {
    var creating by remember { mutableStateOf(false) }
    var editing by remember {
        mutableStateOf(session.query["article"]?.let { asked -> articles.firstOrNull { it.id == asked } })
    }
    AdvancedButton(
        session.adminText("announcements.newArticle"), variant = NessieButtonVariant.Primary,
    ) { creating = true }
    AdvancedOutcome(actions)
    if (articles.isEmpty()) NessieEmptyState(session.adminText("announcements.noArticles"))
    else AdvancedPages(
        session, articles, { it.id }, title = session.adminText("announcements.articles"),
    ) { article ->
        NessieListRow(
            article.text("title"), accessory = NessieRowAccessory.Chevron, onClick = { editing = article },
            subtitle = if (article.text("publishedAt").isEmpty()) session.adminText("announcements.draft")
                else session.adminText("announcements.published"),
        )
    }
    NessieSheet(
        session.adminText("announcements.newArticle"), creating, { creating = false }, size = NessieSheetSize.Large,
    ) {
        AdvancedNewsArticle(session, null, { actions.refresh() }) { published ->
            creating = false
            actions.refresh()
            actions.notice = if (published) session.adminText("announcements.articleSaved")
                else session.adminText("announcements.draftSaved")
        }
    }
    NessieSheet(
        session.adminText("announcements.editArticle"), editing != null, { editing = null },
        size = NessieSheetSize.Large,
    ) {
        editing?.let { article ->
            key(article.id) {
                AdvancedNewsArticle(session, article, { actions.refresh() }) {
                    editing = null
                    actions.refresh()
                }
            }
        }
    }
}
