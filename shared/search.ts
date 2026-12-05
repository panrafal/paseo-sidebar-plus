/**
 * Search ranking for the sidebar's search field (pure). A workspace is searched by its display title, branch,
 * PR number and labels; `searchScore` says whether it matches and how well, higher first.
 *
 * Tiers, best first:
 * 1. a field equals the query exactly (case-sensitive);
 * 2. a field starts with the query, case-sensitive, then case-insensitive;
 * 3. the whole normalised query appears as one phrase in a normalised field, starting at a word;
 * 4. some of the query's words appear in the normalised fields: the more distinct words, the better.
 *
 * Words match whole words; only the last word of the query, the one still being typed, also matches as the start
 * of a word (`foo bar` finds `foo bar*`, not `food` or `rebar`).
 *
 * Normalised: lower-cased, diacritics removed, punctuation and symbols turned into spaces, whitespace collapsed.
 * Within a tier (and token count), a match in the title beats one in the branch, PR number or labels; the list
 * then breaks ties by last activity.
 */

/** The searched fields of one workspace. */
export interface SearchFields {
  /** The display title (`title ?? name`). */
  readonly title: string;
  readonly branch: string | null;
  /** The PR number, when the workspace has one; matches with or without a leading `#`. */
  readonly pullRequest: number | null;
  readonly labels: readonly string[];
}

/** Combining marks left by `normalize("NFD")`. */
const COMBINING_MARKS = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;
/**
 * Characters that are neither letters nor digits: ASCII punctuation and symbols, Latin-1 symbols, general and CJK
 * punctuation, whitespace. Listed rather than `\P{L}` so the pattern needs no Unicode property escapes.
 */
const SEPARATORS = /[\s!-\/:-@\[-`{-~\u00a0-\u00bf\u00d7\u00f7\u2000-\u206f\u2190-\u2bff\u3000-\u303f\uff01-\uff0f\uff1a-\uff20]+/g;

/** Lower-cased, deburred, punctuation dropped, whitespace collapsed. */
export function normalizeForSearch(text: string): string {
  return text.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase().replace(SEPARATORS, " ").trim();
}

const TIER_EXACT = 5;
const TIER_PREFIX = 4;
const TIER_PREFIX_ANY_CASE = 3;
const TIER_PHRASE = 2;
const TIER_TOKENS = 1;

/** Score per tier; token counts and the title bonus stay below one tier step. */
const TIER_STEP = 10_000;
const TOKEN_STEP = 10;
const TITLE_BONUS = 1;

/** The fields as searched, title first; a PR number reads as `#123` and `123`. */
function fieldTexts(fields: SearchFields): { text: string; title: boolean }[] {
  const texts = [{ text: fields.title, title: true }];
  if (fields.branch) texts.push({ text: fields.branch, title: false });
  if (fields.pullRequest !== null)
    texts.push({ text: `#${fields.pullRequest}`, title: false }, { text: String(fields.pullRequest), title: false });
  for (const label of fields.labels) texts.push({ text: label, title: false });
  return texts;
}

/** How well a workspace matches the (trimmed) query; null when it does not match. An empty query matches none. */
export function searchScore(query: string, fields: SearchFields): number | null {
  const raw = query.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const normalizedQuery = normalizeForSearch(raw);
  const queryWords = normalizedQuery.split(" ").filter(Boolean);
  const lastWord = queryWords[queryWords.length - 1];
  const tokens = [...new Set(queryWords)];
  const texts = fieldTexts(fields);
  let tier = 0;
  let title = false;
  const consider = (fieldTier: number, isTitle: boolean) => {
    if (fieldTier > tier || (fieldTier === tier && isTitle && !title)) {
      tier = fieldTier;
      title = isTitle;
    }
  };
  const normalized = texts.map((entry) => {
    const text = normalizeForSearch(entry.text);
    return { ...entry, normalized: text, words: text.split(" ").filter(Boolean) };
  });
  /** A whole word of the field, or for the query's last word the start of one. */
  const hasWord = (words: readonly string[], token: string) =>
    token === lastWord ? words.some((word) => word.startsWith(token)) : words.includes(token);
  for (const entry of normalized) {
    if (entry.text === raw) consider(TIER_EXACT, entry.title);
    else if (entry.text.startsWith(raw)) consider(TIER_PREFIX, entry.title);
    else if (entry.text.toLowerCase().startsWith(lower)) consider(TIER_PREFIX_ANY_CASE, entry.title);
    // Padded so the phrase starts at a word; its last word may end inside one.
    else if (normalizedQuery && ` ${entry.normalized}`.includes(` ${normalizedQuery}`)) consider(TIER_PHRASE, entry.title);
  }
  // Distinct tokens found in any field; the title earns the bonus when it holds one of them.
  const found = tokens.filter((token) => normalized.some((entry) => hasWord(entry.words, token)));
  if (tier === 0) {
    if (found.length === 0) return null;
    tier = TIER_TOKENS;
    title = found.some((token) => hasWord(normalized[0]?.words ?? [], token));
  }
  return tier * TIER_STEP + found.length * TOKEN_STEP + (title ? TITLE_BONUS : 0);
}
