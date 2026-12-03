import fuzzysort from "fuzzysort"
import { escapeHtml } from "@/lib/sanitize"

export interface SearchableItem {
  email: string
  name?: string
  source: "contact" | "known"
}

export interface SearchResult {
  item: SearchableItem
  score: number
  highlightedName: string | null
  highlightedEmail: string
}

interface PreparedItem {
  original: SearchableItem
  namePrepared: Fuzzysort.Prepared | null
  emailPrepared: Fuzzysort.Prepared
}

/** Names over this length or with spam patterns are excluded from fuzzy matching. */
function isSpamLikeName(name: string): boolean {
  return name.length > 50 || /[|]/.test(name)
}

const MIN_QUERY_LENGTH = 2
const CONTACT_BOOST = 100

export class FuzzySearcher {
  private preparedItems: PreparedItem[] = []

  setItems(items: SearchableItem[]): void {
    this.preparedItems = items.map((item) => ({
      original: item,
      namePrepared: item.name && !(item.source === "known" && isSpamLikeName(item.name))
        ? fuzzysort.prepare(item.name)
        : null,
      emailPrepared: fuzzysort.prepare(item.email),
    }))
  }

  search(query: string, limit: number = 10): SearchResult[] {
    if (query.length < MIN_QUERY_LENGTH) {
      return []
    }

    const results: SearchResult[] = []

    for (const prepared of this.preparedItems) {
      const nameResult = prepared.namePrepared
        ? fuzzysort.single(query, prepared.namePrepared)
        : null
      const emailResult = fuzzysort.single(query, prepared.emailPrepared)

      if (!nameResult && !emailResult) {
        continue
      }

      const score = Math.max(
        nameResult ? nameResult.score : -Infinity,
        emailResult ? emailResult.score : -Infinity,
      ) + (prepared.original.source === "contact" ? CONTACT_BOOST : 0)

      results.push({
        item: prepared.original,
        score,
        highlightedName: nameResult
          ? this.highlightMatch(nameResult)
          : null,
        highlightedEmail: emailResult
          ? this.highlightMatch(emailResult)
          : escapeHtml(prepared.original.email),
      })
    }

    results.sort((a, b) => b.score - a.score)

    return results.slice(0, limit)
  }

  /**
   * The target with matched characters in <mark>, everything escaped: names come
   * from the From header of any synced mail, so they must never become markup.
   */
  private highlightMatch(result: Fuzzysort.Result): string {
    const target = result.target
    const marked = new Set(result.indexes)
    let out = ""
    let open = false
    for (let i = 0; i < target.length; i++) {
      const hit = marked.has(i)
      if (hit && !open) { out += "<mark>"; open = true }
      if (!hit && open) { out += "</mark>"; open = false }
      out += escapeHtml(target[i])
    }
    if (open) out += "</mark>"
    return out
  }
}

let searcherInstance: FuzzySearcher | null = null

export function fuzzySearch(
  items: SearchableItem[],
  query: string,
  limit: number = 10
): SearchResult[] {
  if (!searcherInstance) {
    searcherInstance = new FuzzySearcher()
  }
  searcherInstance.setItems(items)
  return searcherInstance.search(query, limit)
}
