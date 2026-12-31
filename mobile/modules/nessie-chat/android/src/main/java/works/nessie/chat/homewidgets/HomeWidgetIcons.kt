package works.nessie.chat

/**
 * A design names its icons as an iPhone does, by SF Symbol. Android draws the nearest one of the Material Icons font
 * the design system carries (`nessie_material_icons.ttf`), by its place in that font.
 */
internal object HomeWidgetIcons {
    /** A plain dot. A row whose icon is missing altogether would lose its line. */
    private const val DOT = 0xef4a

    /**
     * `cloud.sun.fill` is found as `cloud.sun`, and `cloud.sun.bolt.circle.fill` as well: the last parts of a name
     * only say how it is framed or filled, or narrow down what the first ones say.
     */
    fun glyph(name: String): Int {
        var part = name
        while (part.isNotEmpty()) {
            places[part]?.let { return it }
            part = part.substringBeforeLast('.', "")
        }
        return DOT
    }

    private val places: Map<String, Int> = mapOf(
        "sun.max" to 0xe430, "sun.min" to 0xe430, "sunrise" to 0xe1c6, "sunset" to 0xe1c6, "sun.horizon" to 0xe1c6,
        "sun.haze" to 0xe1c6, "moon" to 0xe51c, "moon.stars" to 0xea46, "moon.zzz" to 0xef44, "cloud" to 0xe2bd,
        "cloud.sun" to 0xe3dd, "cloud.moon" to 0xea46, "cloud.rain" to 0xe798, "cloud.drizzle" to 0xe3ea,
        "cloud.heavyrain" to 0xe798, "cloud.snow" to 0xe810, "cloud.bolt" to 0xebdb, "cloud.fog" to 0xe818,
        "smoke" to 0xe818, "snowflake" to 0xeb3b, "wind" to 0xefd8, "tornado" to 0xe199, "hurricane" to 0xebd5,
        "drop" to 0xe798, "humidity" to 0xe798, "umbrella" to 0xf1ad, "thermometer" to 0xf076,
        "thermometer.medium" to 0xf076, "flame" to 0xef55, "water.waves" to 0xe176, "bolt" to 0xea0b,
        "bolt.heart" to 0xeaa2, "leaf" to 0xea35, "tree" to 0xea63, "mountain.2" to 0xe564, "pawprint" to 0xe91d,
        "sparkles" to 0xe65f, "sparkle" to 0xe65f, "star" to 0xe838, "heart" to 0xe87d,
        "heart.text.square" to 0xeaa2, "waveform.path.ecg" to 0xeaa2, "cross" to 0xf109, "pills" to 0xf033,
        "bed.double" to 0xe53a, "lungs" to 0xefd8, "figure.walk" to 0xe536, "figure.run" to 0xe566,
        "figure.mind.and.body" to 0xea78, "bicycle" to 0xe52f, "dumbbell" to 0xeb43, "sportscourt" to 0xea2f,
        "soccerball" to 0xea2f, "gamecontroller" to 0xea28, "house" to 0xe88a, "building" to 0xea40,
        "building.2" to 0xe0af, "building.columns" to 0xe84f, "mappin" to 0xe0c8, "location" to 0xe569,
        "map" to 0xe55b, "globe" to 0xe80b, "safari" to 0xe87a, "car" to 0xe531, "bus" to 0xe530, "tram" to 0xe570,
        "train.side.front.car" to 0xe570, "airplane" to 0xe539, "suitcase" to 0xe8f9, "briefcase" to 0xe8f9,
        "beach.umbrella" to 0xeb3e, "fork.knife" to 0xe56c, "cup.and.saucer" to 0xe541, "mug" to 0xe541,
        "birthday.cake" to 0xe7e9, "gift" to 0xe8b1, "party.popper" to 0xea65, "cart" to 0xe8cc, "bag" to 0xf1cc,
        "basket" to 0xe8cc, "shippingbox" to 0xe1a1, "box.truck" to 0xe558, "tag" to 0xf05b, "percent" to 0xeb58,
        "calendar" to 0xebcc, "calendar.badge.clock" to 0xe878, "calendar.badge.checkmark" to 0xe614,
        "calendar.badge.exclamationmark" to 0xe615, "calendar.day.timeline.left" to 0xe878, "clock" to 0xe8b5,
        "clock.arrow.circlepath" to 0xe889, "alarm" to 0xe855, "timer" to 0xe425, "stopwatch" to 0xe425,
        "hourglass" to 0xe88b, "bell" to 0xe7f4, "checkmark" to 0xe5ca, "checkmark.seal" to 0xef76,
        "checklist" to 0xe6b1, "circle" to 0xef4a, "circle.dotted" to 0xe836, "circle.lefthalf" to 0xe836,
        "square" to 0xeb36, "triangle" to 0xe86b, "hexagon" to 0xeb39, "xmark" to 0xe5cd, "plus" to 0xe145,
        "minus" to 0xe15b, "exclamationmark" to 0xe645, "exclamationmark.triangle" to 0xe002,
        "exclamationmark.circle" to 0xe000, "info" to 0xe88e, "info.circle" to 0xe88e, "questionmark" to 0xe887,
        "questionmark.circle" to 0xe887, "flag" to 0xe153, "target" to 0xe8e1, "scope" to 0xe8e1,
        "arrow.up" to 0xe5d8, "arrow.down" to 0xe5db, "arrow.left" to 0xe5c4, "arrow.right" to 0xe5c8,
        "arrow.up.right" to 0xf1e1, "arrow.down.right" to 0xf1e4, "arrow.clockwise" to 0xe5d5,
        "arrow.triangle.2" to 0xe627, "arrow.triangle.2.circlepath" to 0xe627, "repeat" to 0xe040,
        "arrow.up.arrow.down" to 0xe8d5, "chevron.right" to 0xe5cc, "chevron.left" to 0xe5cb,
        "chevron.up" to 0xe5ce, "chevron.down" to 0xe5cf, "chevron.forward" to 0xe5cc, "chart" to 0xe26b,
        "chart.bar" to 0xe26b, "chart.pie" to 0xe6c4, "chart.line.uptrend.xyaxis" to 0xe8e5,
        "chart.line.downtrend.xyaxis" to 0xe8e3, "chart.line.flattrend.xyaxis" to 0xe8e4,
        "chart.xyaxis.line" to 0xe6e1, "gauge" to 0xe9e4, "gauge.with.dots.needle.bottom.50percent" to 0xe9e4,
        "speedometer" to 0xe9e4, "eurosign" to 0xea15, "dollarsign" to 0xe227, "sterlingsign" to 0xeaf1,
        "banknote" to 0xf041, "creditcard" to 0xe870, "wallet.pass" to 0xe850, "wallet.bifold" to 0xe850,
        "envelope" to 0xe158, "envelope.open" to 0xe151, "envelope.badge" to 0xe158, "tray" to 0xe156,
        "paperplane" to 0xe163, "bubble" to 0xe0ca, "bubble.left" to 0xe0ca, "bubble.right" to 0xe0ca,
        "bubble.left.and.bubble.right" to 0xe0bf, "text.bubble" to 0xe0ca, "message" to 0xe0ca,
        "megaphone" to 0xef49, "newspaper" to 0xeb81, "phone" to 0xe0cd, "video" to 0xe04b, "mic" to 0xe029,
        "headphones" to 0xf01f, "music.note" to 0xe405, "speaker" to 0xe050, "play" to 0xe037, "pause" to 0xe034,
        "stop" to 0xe047, "camera" to 0xe412, "photo" to 0xe3f4, "film" to 0xe02c, "tv" to 0xe333,
        "person" to 0xe7fd, "person.2" to 0xe7ef, "person.3" to 0xf233, "person.crop.circle" to 0xe853,
        "person.wave.2" to 0xf0e2, "figure.and.child.holdinghands" to 0xeb41, "hands.sparkles" to 0xea65,
        "hand.raised" to 0xe925, "hand.thumbsup" to 0xe8dc, "hand.thumbsdown" to 0xe8db, "face.smiling" to 0xe7f2,
        "trophy" to 0xea23, "medal" to 0xea3f, "crown" to 0xea23, "rosette" to 0xea3f, "graduationcap" to 0xe80c,
        "doc" to 0xe873, "doc.text" to 0xe873, "doc.on.doc" to 0xe14d, "doc.plaintext" to 0xe873,
        "note.text" to 0xef42, "note" to 0xe745, "folder" to 0xe2c7, "archivebox" to 0xe149, "bookmark" to 0xe866,
        "book" to 0xea19, "books.vertical" to 0xea19, "text.book.closed" to 0xe865, "list.bullet" to 0xe241,
        "list.number" to 0xe242, "list.clipboard" to 0xe2e6, "clipboard" to 0xe2e6, "receipt" to 0xe8b0,
        "square.grid.2x2" to 0xe9b0, "rectangle.stack" to 0xe53b, "square.stack" to 0xe53b,
        "square.stack.3d.up" to 0xe53b, "tablecells" to 0xe265, "ticket" to 0xe638, "link" to 0xe157,
        "paperclip" to 0xe226, "trash" to 0xe872, "pencil" to 0xe3c9, "square.and.pencil" to 0xe3c9,
        "square.and.arrow.up" to 0xe80d, "magnifyingglass" to 0xe8b6, "eye" to 0xe8f4, "lock" to 0xe897,
        "lock.open" to 0xe898, "key" to 0xe73c, "shield" to 0xe32a, "checkmark.shield" to 0xe8e8,
        "gearshape" to 0xe8b8, "gear" to 0xe8b8, "slider.horizontal.3" to 0xe429, "wrench" to 0xe869,
        "wrench.and.screwdriver" to 0xf10b, "hammer" to 0xf10b, "paintbrush" to 0xe3ae, "paintpalette" to 0xe40a,
        "lightbulb" to 0xe0f0, "brain" to 0xea4a, "brain.head.profile" to 0xea4a, "desktopcomputer" to 0xe30a,
        "laptopcomputer" to 0xe31e, "iphone" to 0xe32c, "ipad" to 0xe32f, "terminal" to 0xeb8e,
        "chevron.left.forwardslash.chevron.right" to 0xe86f, "curlybraces" to 0xead3, "ladybug" to 0xe868,
        "ant" to 0xe868, "cpu" to 0xe322, "server.rack" to 0xe875, "externaldrive" to 0xe1db, "cylinder" to 0xe1db,
        "wifi" to 0xe63e, "battery.100" to 0xe1a4, "power" to 0xe63c, "antenna.radiowaves.left.and.right" to 0xebba,
        "network" to 0xe9f4, "rocket" to 0xeb9b, "burst" to 0xe3e4, "ellipsis" to 0xe5d3, "number" to 0xe9ef,
        "at" to 0xe0e6, "infinity" to 0xeb3d,
    )
}
