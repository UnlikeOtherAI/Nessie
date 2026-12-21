package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class DictationRouteTest {
    @Test fun localDictationNeverFallsThroughToAnUpload() {
        assertEquals(DictationRoute.Local, dictationRoute("ready", true, true, false))
        assertEquals(DictationRoute.Team, dictationRoute("ready", false, true, false))
        assertEquals(DictationRoute.Setup, dictationRoute("ready", false, false, false))
    }

    @Test fun missingLocalModelNeedsConsentForTheTeamRoute() {
        for (phase in listOf("missing", "downloading", "error", "unsupported")) {
            assertEquals(DictationRoute.Ask, dictationRoute(phase, false, true, false))
        }
        assertEquals(DictationRoute.Team, dictationRoute("missing", false, true, true))
        assertEquals(DictationRoute.Unavailable, dictationRoute("unsupported", false, false, false))
        assertEquals(DictationRoute.Unavailable, dictationRoute("missing", false, false, true))
    }
}
