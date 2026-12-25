package works.nessie.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color

/** The faces a stage of a pipeline may wear. */
enum class NessieFace(internal val mark: NessieMarkName) {
    Smile(NessieMarkName.FaceSmile),
    SmilePlus(NessieMarkName.FaceSmilePlus),
    Laugh(NessieMarkName.FaceLaugh),
    Meh(NessieMarkName.FaceMeh),
    Frown(NessieMarkName.FaceFrown),
    Annoyed(NessieMarkName.FaceAnnoyed),
}

/** How a stage looks: a face or an icon, in the stage's own [color] (CSS) when it has one and the tone otherwise. */
data class NessieStage(
    val face: NessieFace? = null,
    val icon: NessieIconName = NessieIconName.LifecycleStage,
    val color: String? = null,
    val tone: NessieTone = NessieTone.Neutral,
)

internal fun NessiePalette.stageTint(stage: NessieStage): Color = stage.color?.let(NessieColor::css)
    ?: if (stage.tone == NessieTone.Neutral) inkSubtle else toneFill(stage.tone)

/**
 * The mark of one stage, the same in pickers, lists, menus and pills. Give it a [label] where the stage's name
 * is not printed beside it.
 */
@Composable
fun NessieStageMark(
    stage: NessieStage,
    modifier: Modifier = Modifier,
    size: NessieIconSize = NessieIconSize.Md,
    label: String? = null,
) {
    val tint = LocalNessiePalette.current.stageTint(stage)
    val face = stage.face
    if (face != null) {
        NessieBrandMark(face.mark, modifier, size = size, tint = tint, label = label)
    } else {
        NessieIcon(stage.icon, modifier, size = size, tint = tint, label = label)
    }
}
