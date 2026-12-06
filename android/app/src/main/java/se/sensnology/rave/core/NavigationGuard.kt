package se.sensnology.rave.core

import java.util.Locale

/** Where a navigation request goes. */
enum class NavAction {
    /** Load in the WebView. */
    INSIDE,

    /** Open in a Custom Tab (the user's browser). */
    BROWSER,

    /** A `mailto:` link: the app's own compose. */
    MAILTO,

    /** `tel:`, `sms:`, `geo:`: hand to another app with a plain VIEW intent. */
    OTHER_APP,

    /** Refused (`intent:`, `javascript:`, `file:`, unknown schemes). */
    BLOCK,
}

object NavigationGuard {
    /** Sign-in pages that refuse WebViews: always in the browser, even during an SSO flow. */
    val OAUTH_PROVIDER_HOSTS = setOf(
        "accounts.google.com",
        "login.microsoftonline.com",
        "login.live.com",
        "login.microsoft.com",
    )

    private val OTHER_APP_SCHEMES = setOf("tel", "sms", "smsto", "geo")

    /**
     * Decides a navigation. [allowForeignInside] is true while foreign main-frame pages may load in
     * the WebView (an auth proxy's sign-in in front of Rave; see [foreignAllowed]).
     */
    fun decide(url: String, origin: Origin, mainFrame: Boolean, allowForeignInside: Boolean): NavAction {
        val colon = url.indexOf(':')
        if (colon <= 0) return NavAction.BLOCK
        val scheme = url.substring(0, colon).lowercase(Locale.ROOT)
        return when (scheme) {
            "mailto" -> NavAction.MAILTO
            in OTHER_APP_SCHEMES -> if (mainFrame) NavAction.OTHER_APP else NavAction.BLOCK
            "about", "blob", "data" -> if (mainFrame) NavAction.BLOCK else NavAction.INSIDE
            "https", "http" -> {
                val target = Origin.of(url) ?: return NavAction.BLOCK
                when {
                    target == origin -> NavAction.INSIDE
                    scheme == "http" -> NavAction.BROWSER
                    mainFrame && allowForeignInside && target.host !in OAUTH_PROVIDER_HOSTS -> NavAction.INSIDE
                    else -> NavAction.BROWSER
                }
            }
            else -> NavAction.BLOCK // intent:, android-app:, javascript:, file:, content:, ...
        }
    }

    /**
     * Whether a foreign main-frame page may load inside: before a Rave session exists (an auth proxy
     * or SSO in front of Rave), while the WebView already shows such a page (its own links and
     * form steps), or when the server redirects a page load (an auth proxy whose session ran out
     * while Rave's did not) — but not a redirect from Rave's own `/api/` (link proxy, OAuth starts).
     */
    fun foreignAllowed(
        hasRaveSession: Boolean,
        showingForeignPage: Boolean,
        isRedirect: Boolean,
        lastInsidePath: String?,
    ): Boolean = when {
        !hasRaveSession -> true
        showingForeignPage -> true
        isRedirect -> lastInsidePath?.startsWith("/api/") != true
        else -> false
    }
}
