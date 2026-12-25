package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val adminAppearanceTabs = listOf("colours", "sections", "styles", "portraits")

/** `/settings/appearance`: colours, sections, styles and agent portraits. */
@Composable
internal fun AdminAppearanceScreen(session: AdminSession) {
    val actions = rememberActions()
    var chosenTab by remember { mutableStateOf<String?>(null) }
    val wanted = chosenTab ?: session.query["tab"] ?: "colours"
    val tab = if (wanted in adminAppearanceTabs) wanted else "colours"

    AdminScreen(
        session.page, session.adminText("settings.appearance.title"), onRefresh = { actions.refresh() },
    ) {
        NessieTabStrip(
            tab, { chosenTab = it },
            adminAppearanceTabs.map { NessieTab(it, session.adminText("settings.appearance.tabs.${it}")) })
        when (tab) {
            "sections" -> AdminAppearanceSections(session, actions.version)
            "styles" -> AdminAppearanceStyles(session, actions.version)
            "portraits" -> AdminAppearancePortraits(session, actions.version)
            else -> AdminAppearanceColours(session, actions.version)
        }
    }
}

/** Navigation style and text size. */
@Composable
private fun AdminAppearanceStyles(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    var saved by remember { mutableStateOf(false) }

    fun save(body: JSONObject) {
        saved = false
        actions.adminSave(
            session, "style", session.adminText("settings.appearance.navigationStyle.saveFailed"),
        ) {
            session.patch("/api/auth/me/preferences", body)
            saved = body.has("navigationStyle")
            session.refreshSession()
        }
    }

    AdminPersonalLoad(
        session, "admin-styles", actions.version + parentVersion,
        load = { session.get("/api/auth/me").obj("user").obj("preferences") },
    ) { preferences ->
        val navigation = preferences.text("navigationStyle").ifEmpty { "classic" }
        val scale = preferences.text("fontScale").ifEmpty { "medium" }
        NessieSection(title = session.adminText("settings.appearance.navigationStyle.title")) {
            NessieChoiceRow(
                session.adminText("settings.appearance.navigationStyle.classic"), navigation == "classic",
                { save(JSONObject().put("navigationStyle", "classic")) },
                detail = session.adminText("settings.appearance.navigationStyle.classicHint"))
            NessieChoiceRow(
                session.adminText("settings.appearance.navigationStyle.tree"), navigation == "tree",
                { save(JSONObject().put("navigationStyle", "tree")) },
                detail = session.adminText("settings.appearance.navigationStyle.treeHint"))
        }
        if (saved) AdminPersonalHint(session.adminText("settings.appearance.navigationStyle.saved"))
        NessieSection(
            title = session.adminText("settings.appearance.textSize.title"),
            footer = session.adminText("settings.appearance.textSize.description"),
        ) {
            listOf("small", "medium", "large").forEach { size ->
                key(size) {
                    NessieChoiceRow(
                        session.adminText("settings.appearance.textSizes.${size}.label"), scale == size,
                        { save(JSONObject().put("fontScale", size)) })
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}
