package se.sensnology.rave.core

/**
 * The camera in the WebView's file chooser (`<input type=file>`): which capture intents go with
 * the picker for the input's `accept` types, and whether `capture` asks for the camera alone.
 * Capture intents need no CAMERA permission as long as the app does not declare it.
 */
object Capture {
    enum class Kind(val extension: String, val prefix: String) {
        IMAGE("jpg", "IMG"),
        VIDEO("mp4", "VID"),
        /** A sound recorder app (it keeps the recording itself and returns its URI). */
        AUDIO("", "REC"),
    }

    /**
     * The capture kinds for `accept` types: pictures for `image/…`, videos for `video/…`, both
     * for no types or `*` (any file); a sound recorder only when audio is asked for by name.
     */
    fun kinds(acceptTypes: Array<String>?): List<Kind> {
        val types = acceptTypes.orEmpty()
            .flatMap { it.split(',') }
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }
        if (types.isEmpty() || types.any { it == "*/*" || it == "*" }) return listOf(Kind.IMAGE, Kind.VIDEO)
        val out = ArrayList<Kind>()
        if (types.any { it.startsWith("image/") || it in IMAGE_EXTENSIONS }) out += Kind.IMAGE
        if (types.any { it.startsWith("video/") || it in VIDEO_EXTENSIONS }) out += Kind.VIDEO
        if (types.any { it.startsWith("audio/") }) out += Kind.AUDIO
        return out
    }

    /** With `capture` set, the camera opens at once (the first kind: a picture when both go). */
    fun direct(captureEnabled: Boolean, kinds: List<Kind>): Kind? = if (captureEnabled) kinds.firstOrNull() else null

    /** The captured file's name, e.g. `IMG_20261210_101502.jpg`. */
    fun fileName(kind: Kind, stamp: String): String = "${kind.prefix}_$stamp.${kind.extension}"

    private val IMAGE_EXTENSIONS = setOf(".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic")
    private val VIDEO_EXTENSIONS = setOf(".mp4", ".mov", ".webm", ".3gp")
}
