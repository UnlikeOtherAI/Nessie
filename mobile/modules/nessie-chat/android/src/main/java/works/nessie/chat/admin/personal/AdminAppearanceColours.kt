package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_THEMES_PATH = "/api/v1/identity/themes"
private val adminBuiltInThemes = listOf(
    "nessie", "daylight", "midnight", "forest", "nebula", "blckwhte", "ocean", "sunset", "rose", "graphite",
    "sandstone", "contrast", "system",
)
private val adminThemeSwatches = mapOf(
    "blckwhte" to listOf("#f8f8f9", "#050505", "#ffffff"), "contrast" to listOf("#000000", "#facc15", "#ffffff"),
    "daylight" to listOf("#eef2f7", "#2563eb", "#111827"), "forest" to listOf("#0a160f", "#047857", "#e5eee8"),
    "graphite" to listOf("#101113", "#64748b", "#e5e7eb"), "midnight" to listOf("#0f172a", "#2563eb", "#e5e7eb"),
    "nebula" to listOf("#3d123e", "#853a8c", "#1f1e1f"), "nessie" to listOf("#0b172a", "#1f6feb", "#ffffff"),
    "ocean" to listOf("#07151c", "#0e7490", "#e4eef3"), "rose" to listOf("#150b11", "#e11d48", "#f2e4ea"),
    "sandstone" to listOf("#f1e9dc", "#b45309", "#2b2018"), "sunset" to listOf("#160d0a", "#c2410c", "#f2e7df"),
    "system" to listOf("#eef2f7", "#7c3aed", "#111827"),
)
private val adminHexColour = Regex("#[0-9a-fA-F]{6}")

private data class AdminThemeChoice(val id: String, val name: String, val colours: List<String>)

private fun adminThemeColour(colours: JSONObject, name: String): String =
    colours.text(name).ifEmpty { colours.obj(name).text("hex") }

private fun adminCustomTheme(theme: JSONObject): AdminThemeChoice {
    val manifest = theme.obj("manifest")
    val source = manifest.optJSONObject("navigation") ?: manifest
    val colours = listOf("rail", "accent", "tx").map { adminThemeColour(source.obj("colors"), it) }
    return AdminThemeChoice("custom:" + theme.id, manifest.text("name"), colours)
}

/** The theme's colours side by side. */
private fun adminThemeSwatch(colours: List<String>): BitmapPainter {
    val picture = Bitmap.createBitmap(160, 120, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(picture)
    val paint = Paint()
    val width = 160f / maxOf(1, colours.size)
    colours.forEachIndexed { index, value ->
        if (adminHexColour.matches(value)) {
            paint.color = Color.parseColor(value)
            canvas.drawRect(index * width, 0f, (index + 1) * width, 120f, paint)
        }
    }
    return BitmapPainter(picture.asImageBitmap())
}

/** The colour choices, the team or organisation default, and uploaded themes. */
@Composable
internal fun AdminAppearanceColours(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    var requestedScope by remember { mutableStateOf("team") }
    var uploading by remember { mutableStateOf(false) }
    var doomed by remember { mutableStateOf<JSONObject?>(null) }
    val failed = session.adminText("settings.appearance.custom.failed")

    AdminPersonalLoad(
        session, "admin-themes", actions.version + parentVersion,
        load = {
            session.get(ADMIN_THEMES_PATH) to
                session.get("/api/auth/me").obj("user").obj("preferences").text("theme")
        },
    ) { (settings, preference) ->
        val themes = settings.rows("themes")
        val used = listOf(preference, settings.text("effectiveDefault"), settings.text("organizationDefault"))
        val organisation = session.viewer.organizationName
            .ifEmpty { session.adminText("settings.appearance.theme.organisation") }
        val list = themes.map { adminCustomTheme(it) } +
            (if ("organization" in used) listOf(AdminThemeChoice("organization", organisation, emptyList()))
            else emptyList()) +
            adminBuiltInThemes.map {
                AdminThemeChoice(
                    it, session.adminText("settings.appearance.themes.${it}.label"),
                    adminThemeSwatches[it].orEmpty())
            }
        val fallback = settings.text("effectiveDefault").ifEmpty { "nessie" }
        val teamDefault = AdminThemeChoice(
            "team-default", session.adminText("settings.appearance.custom.useDefault"),
            list.firstOrNull { it.id == fallback }?.colours.orEmpty())
        val chosen = preference.ifEmpty { "team-default" }
        NessieSectionHeader(session.adminText("settings.appearance.theme.choose"))
        AdminPersonalHint(session.adminText("settings.appearance.theme.chooseDescription"))
        NessiePageMargin {
            NessiePictureGrid(listOf(teamDefault) + list) { choice, modifier ->
                key(choice.id) {
                    val swatch = remember(choice.colours) { adminThemeSwatch(choice.colours) }
                    NessiePictureTile(
                        choice.name, NessiePictureState.Ready(swatch),
                        {
                            actions.adminSave(session, "theme", failed) {
                                session.patch("/api/auth/me/preferences", JSONObject().put("theme", choice.id))
                                session.refreshSession()
                            }
                        },
                        modifier, isSelected = choice.id == chosen)
                }
            }
        }
        val manageTeam = settings.optBoolean("canManageTeam")
        val manageOrganisation = settings.optBoolean("canManageOrganization")
        if (manageTeam || manageOrganisation) {
            AdminPersonalButtons {
                NessieButton(
                    session.adminText("settings.appearance.custom.upload"), { uploading = true },
                    icon = NessieIconName.FileImport)
            }
            val scope = when {
                manageTeam && manageOrganisation -> requestedScope
                manageTeam -> "team"
                else -> "organization"
            }
            if (manageTeam && manageOrganisation) {
                NessiePageMargin {
                    NessieSegmentedControl(
                        session.adminText("settings.appearance.custom.defaultFor"), requestedScope,
                        { requestedScope = it },
                        listOf(
                            NessieOption("team", session.adminText("settings.appearance.custom.thisTeam")),
                            NessieOption(
                                "organization", session.adminText("settings.appearance.custom.organization")),
                        ))
                }
            }
            val current = if (scope == "team") settings.text("teamDefault")
            else settings.text("organizationDefault")
            val teamOnly = themes.filter { it.text("scope") == "team" }.map { "custom:" + it.id }.toSet()
            val automatic = if (scope == "team") session.adminText("settings.appearance.custom.inherit")
            else session.adminText("settings.appearance.custom.builtInDefault")
            val options = listOf(NessieOption("auto", automatic)) +
                list.filter { scope == "team" || it.id !in teamOnly }.map { NessieOption(it.id, it.name) }
            AdminPersonalField(session.adminText("settings.appearance.theme.defaultTheme")) {
                NessieSelect(
                    session.adminText("settings.appearance.theme.defaultTheme"), current.ifEmpty { "auto" },
                    { value ->
                        actions.adminSave(session, "default", failed) {
                            val body = JSONObject().put("scope", scope)
                                .put("value", adminPersonalValue(value.takeIf { it != "auto" }))
                            session.put("$ADMIN_THEMES_PATH/default", body)
                        }
                    },
                    options)
            }
            AdminRemovableThemes(session, settings, manageTeam, manageOrganisation) { doomed = it }
            if (manageOrganisation) {
                NessieSection {
                    NessieListRow(
                        if (list.any { it.id == "organization" }) {
                            session.adminText("settings.appearance.editOrganisationTheme")
                        } else {
                            session.adminText("settings.appearance.setupOrganisationTheme")
                        },
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open("/admin/organisation?tab=appearance") })
                }
            }
            NessieSheet(
                session.adminText("settings.appearance.custom.upload"), uploading, { uploading = false },
                size = NessieSheetSize.Large,
            ) {
                AdminAppearanceUpload(session, manageTeam, manageOrganisation) {
                    uploading = false
                    actions.refresh()
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
    NessieConfirm(
        doomed != null,
        session.adminText(
            "settings.appearance.custom.deleteTitle",
            "name" to doomed?.obj("manifest")?.text("name").orEmpty()),
        session.adminText("settings.appearance.custom.delete"), session.adminText("settings.common.cancel"),
        onConfirm = {
            val theme = doomed
            doomed = null
            if (theme != null) {
                actions.adminSave(session, "delete", failed) {
                    session.delete(
                        "$ADMIN_THEMES_PATH/${segment(theme.id)}?scope=${adminQuery(theme.text("scope"))}")
                }
            }
        },
        onDismiss = { doomed = null },
        message = session.adminText("settings.appearance.custom.deleteConsequence"),
    )
}

@Composable
private fun AdminRemovableThemes(
    session: AdminSession, settings: JSONObject, manageTeam: Boolean, manageOrganisation: Boolean,
    remove: (JSONObject) -> Unit,
) {
    val removable = settings.rows("themes").filter {
        if (it.text("scope") == "team") manageTeam else manageOrganisation
    }
    if (removable.isEmpty()) return
    NessieSection {
        removable.forEach { theme ->
            key(theme.id) {
                NessieListRow(
                    session.adminText(
                        "settings.appearance.custom.deleteLabel",
                        "name" to theme.obj("manifest").text("name")),
                    subtitle = if (theme.text("scope") == "organization") {
                        session.adminText("settings.appearance.custom.organization")
                    } else {
                        session.adminText("settings.appearance.custom.thisTeam")
                    },
                    meta = if (settings.text("effectiveDefault") == "custom:" + theme.id) {
                        session.adminText("settings.appearance.default")
                    } else {
                        null
                    },
                    destructive = true, onClick = { remove(theme) })
            }
        }
    }
}
