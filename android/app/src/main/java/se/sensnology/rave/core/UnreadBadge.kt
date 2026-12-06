package se.sensnology.rave.core

/**
 * The unread count on the launcher icon. Android has no badge API: launchers draw the icon badge
 * from the app's notifications. Launcher3 (Pixel and AOSP-based launchers) counts every
 * non-summary notification as `max(1, notification.number)` and ignores group summaries; OEM
 * launchers that show numbers (ColorOS/OxygenOS, One UI, MIUI) sum `notification.number` too. So
 * the app keeps **one** mail notification (tag [MAIL_TAG]) whose number is the unread count:
 * every launcher then shows that count (or a dot, where it shows no numbers). A group with a
 * numbered summary and children numbered 0 would show the number of children on Launcher3.
 */
object UnreadBadge {
    /** The single mail notification's tag (id 0). */
    const val MAIL_TAG = "rave-mail"

    sealed class Action {
        /** Nothing to do (no mail notification showing: Android cannot badge without one). */
        data object None : Action()

        /** Unread is 0: remove the mail notifications, so the badge goes. */
        data object Cancel : Action()

        /** Renumber the showing mail notification, silently. */
        data class Renumber(val count: Int) : Action()
    }

    /**
     * What a new count (a `badge` push, the page's `unread`, a mail push while the app is in
     * front) does to the notifications: [showing] is whether the mail notification is up,
     * [current] its number.
     */
    fun plan(unread: Int?, showing: Boolean, current: Int): Action = when {
        unread == null || unread < 0 -> Action.None
        unread == 0 -> Action.Cancel
        !showing || unread == current -> Action.None
        else -> Action.Renumber(unread)
    }

    /** A count from a payload or the page: a sane non-negative number, or null. */
    fun sane(value: Any?): Int? = when (value) {
        is Int -> value.takeIf { it >= 0 }
        is Long -> value.takeIf { it in 0..Int.MAX_VALUE }?.toInt()
        is Double -> value.takeIf { it >= 0 && it <= Int.MAX_VALUE && it == Math.floor(it) }?.toInt()
        else -> null
    }

    /**
     * ColorOS and OxygenOS (one system since 2021; also realme UI) show no icon badge until the
     * user ticks "App icon badges" in the app's notification settings, which an app cannot do.
     */
    fun needsBadgeSettingTip(manufacturer: String?): Boolean =
        manufacturer?.trim()?.lowercase() in setOf("oneplus", "oppo", "realme")
}
