/**
 * Ranking tables that are data, not logic: language-code aliases and the maintenance tags
 * suggestions demote. Kept apart from the ranking engine so the engine reads as algorithm only.
 */

/**
 * High-confidence abbreviations that should work even before the popularity snapshot is available.
 * Language codes are the common case: typing `en` should complete `language:english`, not a
 * two-letter artist name.
 */
export const LANGUAGE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  ar: ["arabic"],
  bg: ["bulgarian"],
  cn: ["chinese"],
  cs: ["czech"],
  da: ["danish"],
  de: ["german"],
  el: ["greek"],
  en: ["english"],
  es: ["spanish"],
  et: ["estonian"],
  fa: ["persian"],
  fi: ["finnish"],
  fr: ["french"],
  he: ["hebrew"],
  hi: ["hindi"],
  hr: ["croatian"],
  hu: ["hungarian"],
  id: ["indonesian"],
  it: ["italian"],
  ja: ["japanese"],
  jp: ["japanese"],
  ko: ["korean"],
  kr: ["korean"],
  lt: ["lithuanian"],
  lv: ["latvian"],
  nl: ["dutch"],
  no: ["norwegian"],
  pl: ["polish"],
  pt: ["portuguese"],
  ro: ["romanian"],
  ru: ["russian"],
  sk: ["slovak"],
  sl: ["slovenian"],
  sr: ["serbian"],
  sv: ["swedish"],
  th: ["thai"],
  tr: ["turkish"],
  uk: ["ukrainian"],
  vi: ["vietnamese"],
  zh: ["chinese"],
};

/**
 * Gallery-common bookkeeping tags that users almost never search for. Their counts are real but
 * would otherwise put them above content tags for short prefixes (`re` -> `replaced`).
 */
export const MAINTENANCE_TAGS: Readonly<Record<string, true>> = {
  "already uploaded": true,
  "extraneous ads": true,
  replaced: true,
};
