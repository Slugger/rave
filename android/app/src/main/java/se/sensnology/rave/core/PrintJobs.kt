package se.sensnology.rave.core

/** Names for print jobs (shown in Android's print queue and as the default PDF file name). */
object PrintJobs {
    private const val MAX_TITLE = 80

    /** `Rave – <subject>`, or `Rave` without one; control characters and runs of space folded. */
    fun jobName(title: String?): String {
        val clean = title.orEmpty()
            .map { if (it.isISOControl() || it.isWhitespace()) ' ' else it }
            .joinToString("")
            .replace(Regex(" +"), " ")
            .trim()
        if (clean.isEmpty()) return "Rave"
        val short = if (clean.length > MAX_TITLE) clean.take(MAX_TITLE - 1).trimEnd() + "…" else clean
        return "Rave – $short"
    }
}
