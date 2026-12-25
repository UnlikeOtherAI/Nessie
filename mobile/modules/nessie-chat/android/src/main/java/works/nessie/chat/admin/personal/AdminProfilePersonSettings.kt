package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_PERSON_COLOUR = "person.colour"
private const val ADMIN_FORM_OF_ADDRESS = "person.formOfAddress"
private const val ADMIN_TIME_ZONE = "clock.timeZone"
private const val ADMIN_FORM_OF_ADDRESS_LIMIT = 60
private val adminPersonColours = listOf("orange", "blue", "green", "violet", "pink", "sun")

internal fun adminScopedSettingsPath(keys: List<String>, teamId: String = ""): String {
    val path = "/api/v1/workflows/settings/scoped?keys=" + keys.joinToString(",") { adminQuery(it) } +
        "&scope=user"
    return if (teamId.isEmpty()) path else path + "&teamId=" + adminQuery(teamId)
}

internal fun adminSetting(data: JSONObject, key: String): JSONObject =
    data.rows("settings").firstOrNull { it.text("key") == key } ?: JSONObject()

/** The person's colour, how agents address them, and the clock they keep. */
@Composable
internal fun AdminProfilePersonSettings(session: AdminSession) {
    val actions = rememberActions()
    var address by remember { mutableStateOf<String?>(null) }
    var saved by remember { mutableStateOf(false) }
    var choosingZone by remember { mutableStateOf(false) }

    fun write(key: String, value: Any, failure: String, done: () -> Unit = {}) {
        actions.adminSave(session, key, failure) {
            val body = JSONObject().put("scope", "user").put("locked", false).put("value", value)
            session.put("/api/v1/workflows/settings/scoped/" + segment(key), body)
            done()
        }
    }

    AdminPersonalLoad(session, "admin-person-settings", actions.version, load = {
        val person = session.get(adminScopedSettingsPath(listOf(ADMIN_PERSON_COLOUR, ADMIN_FORM_OF_ADDRESS)))
        val zone = session.get(adminScopedSettingsPath(listOf(ADMIN_TIME_ZONE), session.viewer.teamId))
        person to zone
    }) { (person, zone) ->
        val colour = adminSetting(person, ADMIN_PERSON_COLOUR).text("value")
        AdminPersonalHint(session.adminText("settings.personSettings.colourHint"))
        AdminPersonalField(session.adminText("settings.personSettings.colour")) {
            NessieSelect(
                session.adminText("settings.personSettings.colour"), colour.ifEmpty { null },
                { chosen ->
                    if (chosen != colour) {
                        write(
                            ADMIN_PERSON_COLOUR, chosen,
                            session.adminText("settings.personSettings.colourFailed"))
                    }
                },
                adminPersonColours.map {
                    NessieOption(it, session.adminText("settings.personSettings.colours.${it}"))
                })
        }

        val stored = adminSetting(person, ADMIN_FORM_OF_ADDRESS).text("value")
        AdminPersonalField(
            session.adminText("settings.personSettings.formOfAddressLabel"),
            help = session.adminText("settings.personSettings.formOfAddressHint"),
        ) {
            NessieTextField(
                address ?: stored,
                {
                    address = it.take(ADMIN_FORM_OF_ADDRESS_LIMIT)
                    saved = false
                },
                session.adminText("settings.personSettings.formOfAddressPlaceholder"),
                maxLength = ADMIN_FORM_OF_ADDRESS_LIMIT)
        }
        AdminPersonalButtons {
            NessieButton(
                session.adminText("settings.personSettings.save"),
                {
                    val next = (address ?: stored).trim()
                    if (next != stored) {
                        saved = false
                        write(
                            ADMIN_FORM_OF_ADDRESS, adminPersonalValue(next.ifEmpty { null }),
                            session.adminText("settings.personSettings.formOfAddressFailed")) { saved = true }
                    }
                },
                variant = NessieButtonVariant.Primary, isLoading = actions.busy == ADMIN_FORM_OF_ADDRESS)
        }
        if (saved) AdminPersonalHint(session.adminText("settings.personSettings.saved"))

        val setting = adminSetting(zone, ADMIN_TIME_ZONE)
        val value = setting.obj("value")
        val current = value.text("timeZone").ifEmpty { "UTC" }
        val follows = value.optBoolean("followsDevice")
        val device = adminDeviceZone()
        val automatic = session.adminText(
            "settings.personSettings.timeZoneAutomatic", "zone" to adminZoneName(device))
        NessieSection {
            NessieListRow(
                session.adminText("settings.personSettings.timeZoneLabel"),
                subtitle = if (follows) automatic else adminZoneName(current),
                accessory = NessieRowAccessory.Chevron, onClick = { choosingZone = true })
        }
        val hint = session.adminText("settings.personSettings.timeZoneHint")
        AdminPersonalHint(
            when {
                follows -> hint + " " + session.adminText("settings.personSettings.timeZoneFollows")
                setting.text("setAtScope") == "user" && device != current -> hint + " " + session.adminText(
                    "settings.personSettings.timeZoneDeviceElsewhere", "zone" to adminZoneName(device))
                else -> hint
            })
        val options = remember(automatic) {
            listOf(NessieOption("device", automatic)) +
                adminPersonalZones().map { NessieOption(it, adminZoneName(it)) }
        }
        NessieSelectSheet(
            session.adminText("settings.personSettings.timeZoneLabel"), choosingZone, { choosingZone = false },
            options, session.adminText("settings.personSettings.timeZoneLabel"),
            if (follows) "device" else current,
        ) { chosen ->
            val next = if (chosen == "device") {
                JSONObject().put("timeZone", device).put("followsDevice", true)
            } else {
                JSONObject().put("timeZone", chosen)
            }
            write(ADMIN_TIME_ZONE, next, session.adminText("settings.personSettings.timeZoneFailed"))
        }
    }
    AdminPersonalProblem(actions.error)
}
