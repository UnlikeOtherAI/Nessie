package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import works.nessie.ui.*

internal val accountsWidgetMarks = listOf("chat", "help", "message", "sparkle", "headset", "wave")

/** The widget's own drawing of each mark (`WEBSITE_CHAT_MARK_PATHS`). */
internal fun accountsWidgetMark(name: String) = when (name) {
    "message" -> NessieMarkName.BubbleMessage
    "help" -> NessieMarkName.BubbleHelp
    "sparkle" -> NessieMarkName.BubbleSparkle
    "headset" -> NessieMarkName.BubbleHeadset
    "wave" -> NessieMarkName.BubbleWave
    else -> NessieMarkName.BubbleChat
}

/** What stands on the accent: white on a dark one, near-black on a light one (`textOnAccent`). */
internal fun accountsWidgetInk(accent: String): Color {
    val luminance = NessieColorMath.contrast(accent, "#000000") * 0.05 - 0.05
    return if (luminance > 0.55) Color(0xFF0B172A) else Color.White
}

/** The bubble's own colour as the accent of whatever is drawn inside. */
@Composable
internal fun AccountsWidgetAccent(accent: String, content: @Composable () -> Unit) {
    val palette = NessieTheme.palette.applying(mapOf(NessieColorRole.Accent to accent))
    CompositionLocalProvider(LocalNessiePalette provides palette, content = content)
}

/** Step 1: what the bubble and the panel look like. */
@Composable
internal fun AccountsWidgetLook(context: AccountsWidgetContext) {
    val look = context.widget.obj("appearance")
    var more by remember { mutableStateOf(false) }
    fun label(key: String) = context.label(key)
    val required = label("web.look.required")

    @Composable
    fun pick(key: String, field: String, choices: List<String>, prefix: String) = ClientMarketingChoice(
        label(key), look.text(field), choices.map { it to label("$prefix.$it") }) { context.appearance(field, it) }

    @Composable
    fun text(key: String, field: String, limit: Int, help: String? = null, needed: Boolean = true,
        multiline: Boolean = false) = AccountsSetting(label(key), look.text(field),
        { context.appearance(field, it.trim()) }, help = help, limit = limit, rule = required, multiline = multiline,
        valid = { !needed || it.isNotBlank() })

    NessieSection(title = label("web.look.title")) {
        AccountsSetting(label("web.page.rename"), context.widget.text("label"),
            { context.change("label", it.trim()) }, limit = 80, rule = required, valid = String::isNotBlank)
        AccountsWidgetDevices(context)
        NessiePageMargin {
            NessieColorPicker(label("web.look.colour"), look.text("accent"), { context.appearance("accent", it) })
        }
        PageNote(label("web.look.colourHelp"))
        AccountsWidgetMarks(context)
        pick("web.look.corner", "position", listOf("bottom-left", "bottom-right"), "web.look.corners")
        pick("web.look.shape", "shape", listOf("circle", "rounded", "pill"), "web.look.shapes")
        if (look.text("shape") == "pill") text("web.look.label", "label", 40)
        pick("web.look.size", "size", listOf("small", "medium", "large"), "web.look.sizes")
        text("web.look.panelTitle", "title", 60, label("web.look.panelTitleHelp"))
        text("web.look.welcome", "welcome", 300, label("web.look.welcomeHelp"), needed = false, multiline = true)
        if (look.isNull("localization")) PageButton(label("web.look.translationSettings")) {
            context.session.open("/comms/translation-settings")
        }
        NessieDisclosure(label("web.look.more"), more, { more = it }) {
            pick("web.look.theme", "theme", listOf("auto", "light", "dark"), "web.look.themes")
            AccountsSetting(label("web.look.offset") + " (" + label("web.look.offsetUnit") + ")",
                look.optInt("offset").toString(), { context.appearance("offset", it.toInt()) }, limit = 2,
                rule = label("web.look.offsetRule"), keyboard = KeyboardType.Number,
                valid = { it.toIntOrNull() in 8..64 })
            ClientsSwitchRow(label("web.look.poweredBy"), look.optBoolean("poweredBy"), {
                context.appearance("poweredBy", it)
            }, context.refused)
        }
    }
}

@Composable
private fun AccountsWidgetDevices(context: AccountsWidgetContext) {
    val chosen = context.widget.obj("appearance").accountStrings("devices")
    val all = listOf("mobile", "tablet", "desktop")
    PageNote(context.label("web.look.devices") + ". " + context.label("web.look.devicesHelp"))
    for (device in all) ClientsSwitchRow(context.label("web.look.device.$device"), device in chosen, { enabled ->
        context.appearance("devices",
            accountsWidgetArray(all.filter { if (it == device) enabled else it in chosen }))
    }, context.refused)
    if (chosen.isEmpty()) PageNote(context.label("web.look.devicesHidden"))
}

/** The six marks drawn on the chosen colour, and an emoji instead of any of them. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AccountsWidgetMarks(context: AccountsWidgetContext) {
    val look = context.widget.obj("appearance")
    val icon = look.obj("icon")
    val plain = clientMarketingBody("kind" to "mark", "name" to "chat")
    PageNote(context.label("web.look.mark"))
    AccountsWidgetAccent(look.text("accent")) {
        NessiePageMargin {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                for (name in accountsWidgetMarks) {
                    val selected = icon.text("kind") == "mark" && icon.text("name") == name
                    val palette = LocalNessiePalette.current
                    NessiePressable(
                        { context.appearance("icon", clientMarketingBody("kind" to "mark", "name" to name)) },
                        Modifier.size(NessieSize.touchTarget).background(palette.accent, CircleShape)
                            .border(NessieSpace.s2, if (selected) palette.ink else Color.Transparent, CircleShape),
                        feedback = NessieFeedback.Fade,
                        label = context.label("web.look.marks.$name"),
                        isSelected = selected,
                        contentAlignment = Alignment.Center,
                    ) {
                        NessieBrandMark(accountsWidgetMark(name), size = NessieIconSize.Lg,
                            tint = accountsWidgetInk(look.text("accent")))
                    }
                }
            }
        }
    }
    AccountsSetting(context.label("web.look.emoji"), icon.text("emoji"), { emoji ->
        context.appearance("icon",
            if (emoji.isBlank()) plain else clientMarketingBody("kind" to "emoji", "emoji" to emoji.trim()))
    }, help = context.label("web.look.emojiHint"), limit = 8)
    if (icon.text("kind") == "emoji") PageButton(context.label("web.look.emojiRemove")) {
        context.appearance("icon", plain)
    }
}
