package works.nessie.ui.gallery

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieAvatar
import works.nessie.ui.NessieBrandMark
import works.nessie.ui.NessieDot
import works.nessie.ui.NessieFace
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize
import works.nessie.ui.NessieMarkName
import works.nessie.ui.NessiePersonTone
import works.nessie.ui.NessiePill
import works.nessie.ui.NessieStage
import works.nessie.ui.NessieStageMark
import works.nessie.ui.NessieTone

@Composable
internal fun BrandMarkSample() {
    Flow {
        for (name in NessieMarkName.entries) NessieBrandMark(name, size = NessieIconSize.Xl, label = name.name)
        NessieAvatar("Priya Novak", mark = NessieMarkName.Whatsapp)
    }
}

private val sampleStages = listOf(
    NessieStage(NessieFace.Smile, color = "#88929e"),
    NessieStage(NessieFace.Meh, color = "#54a9ed"),
    NessieStage(NessieFace.SmilePlus, color = "#eb9742"),
    NessieStage(NessieFace.Laugh, color = "#54b87a"),
    NessieStage(NessieFace.Frown, color = "#d57578"),
    NessieStage(NessieFace.Annoyed, color = "#a48acc"),
    NessieStage(icon = NessieIconName.Trophy, tone = NessieTone.Success),
    NessieStage(icon = NessieIconName.Handshake, tone = NessieTone.Info),
    NessieStage(),
)

@Composable
internal fun StageMarkSample() {
    Flow {
        for (stage in sampleStages) NessieStageMark(stage, size = NessieIconSize.Lg)
    }
    Flow {
        NessiePill("Client", stage = sampleStages[3])
        NessiePill("Trial", stage = sampleStages[6])
    }
    Flow {
        for (person in NessiePersonTone.entries) NessieDot(person = person, label = person.name)
    }
}
