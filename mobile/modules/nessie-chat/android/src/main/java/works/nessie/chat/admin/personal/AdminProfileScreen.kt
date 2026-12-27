package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.graphics.painter.Painter
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

private val adminProviderKeys = mapOf(
    "uoa" to "unlikeOtherAuthenticator", "oidc" to "openIdConnect", "saml" to "saml",
    "local-bootstrap" to "localAccount", "custom" to "custom",
)

private enum class AdminProfileSheet { Photo, Personal }

/** `/settings/profile`: who the person is in this team, and the doorways to their own settings. */
@Composable
internal fun AdminProfileScreen(session: AdminSession) {
    val actions = rememberActions()
    val viewer = session.viewer
    var sheet by remember { mutableStateOf<AdminProfileSheet?>(null) }
    val statuses = readPage("admin-profile-statuses", actions.version) {
        adminPersonalList(session, "/api/v1/identity/statuses")
    }
    val providers = readPage("admin-sign-in-providers", actions.version) {
        adminPersonalList(session, "/api/auth/providers")
    }
    val portrait = rememberAdminPortrait(session, actions.version)

    AdminScreen(session.page, session.adminText("settings.profile.title"), onRefresh = { actions.refresh() }) {
        val active = statuses.value?.firstOrNull { it.optBoolean("activeNow") }
        val activeText = active?.let { status ->
            listOf(status.text("emoji"), status.text("label")).filter { it.isNotEmpty() }.joinToString(" ")
        }?.ifEmpty { null }
        NessieSection {
            NessieListRow(
                viewer.displayName.ifEmpty { viewer.email },
                subtitle = viewer.email.ifEmpty { null }, meta = activeText,
                leading = NessieRowLeading.Avatar(viewer.displayName, image = portrait))
            NessieValueRow(session.adminText("settings.profile.organisation"), viewer.organizationName)
            NessieValueRow(session.adminText("settings.profile.team"), viewer.teamName)
            val providerKey = adminProviderKeys[viewer.providerType]
            val provider = providers.value?.firstOrNull { it.text("providerId") == viewer.authProviderId }
            NessieListRow(
                session.adminText("settings.profile.provider"),
                subtitle = if (providerKey == null) provider?.text("label").orEmpty().ifEmpty { viewer.authProviderId }
                    else session.adminText("settingsConnections.profileProvider.${providerKey}"),
                meta = provider?.text("url")?.ifEmpty { null })
        }
        NessieSection {
            NessieListRow(
                session.adminText("settings.avatar.title"), accessory = NessieRowAccessory.Chevron,
                onClick = { sheet = AdminProfileSheet.Photo })
            NessieListRow(
                session.adminText("settings.statuses.title"), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open(adminPersonalPath(session, "status")) })
            NessieListRow(
                session.adminText("settings.personSettings.title"),
                subtitle = session.adminText("settings.personSettings.description"),
                accessory = NessieRowAccessory.Chevron, onClick = { sheet = AdminProfileSheet.Personal })
            NessieListRow(
                session.adminText("settings.notifications.title"), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open(adminPersonalPath(session, "notifications")) })
        }
        if (!viewer.isGuest && viewer.isUoa) AdminProfileTelephone(session, actions.version)
        if (viewer.writesToClients) AdminProfileSignature(session)
        AdminProfileUsage(session)
        AdminPersonalButtons {
            NessieButton(
                session.adminText("settings.profile.signOut"), { session.signOut() },
                icon = NessieIconName.SignOut)
        }
    }

    NessieSheet(
        session.adminText("settings.avatar.title"), sheet == AdminProfileSheet.Photo, { sheet = null },
        size = NessieSheetSize.Large,
    ) {
        AdminProfilePicture(session, portrait) { actions.refresh() }
    }
    NessieSheet(
        session.adminText("settings.personSettings.title"), sheet == AdminProfileSheet.Personal,
        { sheet = null }, size = NessieSheetSize.Large,
    ) {
        AdminProfilePersonSettings(session)
    }
}

@Composable
private fun AdminProfileUsage(session: AdminSession) {
    val choice = LocalPagePalette.current["productCounts"].orEmpty()
    if (choice.isEmpty()) return
    val enabled = choice == "on" || choice == "saving-on"
    val saving = choice == "saving-on" || choice == "saving-off"
    val status = if (enabled) "settings.productUsage.on" else "settings.productUsage.off"
    fun save(on: Boolean) = session.page.emit("product-counts", if (on) "on" else "off")
    NessieSection(title = session.adminText("settings.productUsage.title")) {
        NessieSwitchRow(
            session.adminText("settings.productUsage.choice"), enabled, ::save,
            detail = session.adminText(if (saving) "common.saving" else status), isBusy = saving)
        AdvancedFold(session.adminText("settings.productUsage.detailsTitle")) {
            AdminPersonalHint(session.adminText("settings.productUsage.phoneDetails"))
        }
        AdvancedFold(session.adminText("settings.productUsage.privacyTitle")) {
            AdminPersonalHint(session.adminText("settings.productUsage.privacy"))
        }
        AdvancedFold(session.adminText("settings.productUsage.retentionTitle")) {
            AdminPersonalHint(session.adminText("settings.productUsage.retention"))
        }
    }
    if (choice == "failed") {
        NessieNotice(session.adminText("settings.productUsage.saveError"), tone = NessieTone.Danger) {
            NessieButton(session.adminText("settings.productUsage.saveOff"), { save(false) })
        }
    }
}

/** Where the person's own picture is served from, when they have one. */
private fun adminPortraitPath(session: AdminSession): String? {
    if (session.viewer.isUoa) return "/api/v1/identity/users/" + segment(session.viewer.userId) + "/avatar"
    val attachment = session.viewer.raw.obj("user").text("avatarAttachmentId")
    return if (attachment.isEmpty()) null else "/api/attachments/" + segment(attachment)
}

/** The signed-in person's picture, or null while there is none to draw. */
@Composable
private fun rememberAdminPortrait(session: AdminSession, version: Int): Painter? {
    val path = adminPortraitPath(session)
    val revision = LocalPagePalette.current["userPhotoRevision"]
    val picture by produceState("", path, version, revision) {
        value = try {
            if (path == null) "" else session.page.avatar(path)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            ""
        }
    }
    return menuPicture(picture)
}
