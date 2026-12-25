package works.nessie.chat

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import java.io.IOException
import org.json.JSONObject
import works.nessie.ui.*

/** The portrait offer: a style, then what it asks for. Nothing is generated until the action is pressed. */
@Composable
internal fun CardPortrait(card: ConversationCard, block: JSONObject,
    values: MutableMap<String, Any>, enabled: Boolean) {
    val t = card.t
    val style = values["portraitStyle"] as? String ?: ""
    val styleLabels = mapOf(
        "photo" to "Real person", "illustrated" to "Illustrated person", "character" to "Character",
        "abstract" to "Abstract", "house" to "House style",
    )
    if (block.optBoolean("locked")) NessieNotice(t("Your organisation or team sets this portrait style."))
    CardText(t("Choose a style"), NessieTextRole.BodyStrong)
    block.cardStrings("styles").forEach { option ->
        Row(verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            samples[option].orEmpty().forEach { PortraitSample(it) }
            NessieChoiceRow(t(styleLabels[option] ?: option), isSelected = style == option,
                onClick = { values["portraitStyle"] = option }, modifier = Modifier.weight(1f), enabled = enabled)
        }
    }
    if (style == "photo" || style == "illustrated") {
        val fields = mapOf(
            "gender" to ("Gender" to mapOf("woman" to "Woman", "man" to "Man", "nonBinary" to "Non-binary")),
            "hairColour" to ("Hair colour" to mapOf("black" to "Black", "darkBrown" to "Dark brown",
                "lightBrown" to "Light brown", "blond" to "Blond", "auburn" to "Auburn", "red" to "Red",
                "grey" to "Grey", "white" to "White", "noHair" to "No hair", "other" to "Another colour")),
            "skinColour" to ("Skin colour" to mapOf("veryLight" to "Very light", "light" to "Light",
                "lightMedium" to "Light-medium", "medium" to "Medium", "mediumDark" to "Medium-dark",
                "dark" to "Dark", "deep" to "Deep")),
        )
        fields.forEach { (key, field) ->
            DevChoice(t(field.first), values[key] as? String ?: "",
                listOf("" to t("No preference")) + field.second.map { it.key to t(it.value) }, enabled) {
                values[key] = it
            }
        }
        NessieFormField(t("Anything specific? (optional)")) {
            NessieTextField(values["details"] as? String ?: "", { values["details"] = it },
                t("For example, round glasses or a green jumper"), enabled = enabled, maxLength = 300)
        }
    } else if (style == "character") {
        NessieFormField(t("Character")) {
            NessieTextField(values["character"] as? String ?: "", { values["character"] = it },
                t("For example, a little loch monster"), enabled = enabled, maxLength = 120)
        }
    }
}

/** The pictures the web shows beside each style, shipped with the app (admin/public/portrait-styles). */
private val samples = mapOf("photo" to listOf("photo"), "illustrated" to listOf("illustrated"),
    "character" to listOf("nessie", "robot"), "abstract" to listOf("abstract"))

@Composable
private fun PortraitSample(name: String) {
    val context = LocalContext.current
    val picture = remember(name) {
        try {
            context.assets.open("portrait-styles/portrait-$name.webp").use(BitmapFactory::decodeStream)
                ?.asImageBitmap()
        } catch (_: IOException) { null }
    }
    if (picture != null) Image(picture, contentDescription = null, Modifier.size(48.dp))
}
