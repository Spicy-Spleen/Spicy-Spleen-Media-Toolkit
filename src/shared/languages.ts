// Language tags: files carry anything from proper ISO 639-2 codes ("eng") to two-letter codes
// ("en"), regional tags ("en-US") or full words ("English", "Japanese", "Deutsch"). MP4 only
// keeps ISO 639-2 codes and silently drops the rest, so the app normalises every tag when it
// reads a file, matches on the code, and writes the code.
// Codes are ISO 639-2/B, the form Matroska uses (ger, fre, chi...).

const CODES: Record<string, string[]> = {
  eng: ["english", "en", "engl"],
  jpn: ["japanese", "ja", "jp", "jap", "nihongo", "日本語"],
  fre: ["french", "fr", "fra", "français", "francais"],
  ger: ["german", "de", "deu", "deutsch"],
  spa: ["spanish", "es", "español", "espanol", "castilian", "castellano", "latin american spanish"],
  ita: ["italian", "it", "italiano"],
  por: ["portuguese", "pt", "português", "portugues", "brazilian portuguese"],
  rus: ["russian", "ru", "русский"],
  chi: ["chinese", "zh", "zho", "mandarin", "中文"],
  yue: ["cantonese"],
  kor: ["korean", "ko", "한국어"],
  dut: ["dutch", "nl", "nld", "nederlands"],
  pol: ["polish", "pl", "polski"],
  swe: ["swedish", "sv", "svenska"],
  nor: ["norwegian", "no", "nb", "nob", "norsk"],
  dan: ["danish", "da", "dansk"],
  fin: ["finnish", "fi", "suomi"],
  tur: ["turkish", "tr", "türkçe"],
  ara: ["arabic", "ar"],
  heb: ["hebrew", "he", "iw"],
  hin: ["hindi", "hi"],
  tha: ["thai", "th"],
  vie: ["vietnamese", "vi"],
  ind: ["indonesian", "id"],
  may: ["malay", "ms", "msa"],
  tgl: ["tagalog", "filipino", "tl", "fil"],
  gre: ["greek", "el", "ell"],
  cze: ["czech", "cs", "ces"],
  hun: ["hungarian", "hu", "magyar"],
  rum: ["romanian", "ro", "ron"],
  ukr: ["ukrainian", "uk"],
  cat: ["catalan", "ca"],
  per: ["persian", "farsi", "fa", "fas"],
};

const LOOKUP = new Map<string, string>();
for (const [code, names] of Object.entries(CODES)) {
  LOOKUP.set(code, code);
  for (const n of names) LOOKUP.set(n, code);
}

const NAMES: Record<string, string> = {
  eng: "English", jpn: "Japanese", fre: "French", ger: "German", spa: "Spanish", ita: "Italian",
  por: "Portuguese", rus: "Russian", chi: "Chinese", yue: "Cantonese", kor: "Korean", dut: "Dutch",
  pol: "Polish", swe: "Swedish", nor: "Norwegian", dan: "Danish", fin: "Finnish", tur: "Turkish",
  ara: "Arabic", heb: "Hebrew", hin: "Hindi", tha: "Thai", vie: "Vietnamese", ind: "Indonesian",
  may: "Malay", tgl: "Tagalog", gre: "Greek", cze: "Czech", hun: "Hungarian", rum: "Romanian",
  ukr: "Ukrainian", cat: "Catalan", per: "Persian",
};

/**
 * "English" → "eng", "en-US" → "eng", "Japanese (Dub)" → "jpn", "und"/"" → null.
 * An unrecognised three-letter tag is kept as is (it may be a valid code we don't list);
 * anything else unrecognised counts as no tag.
 */
export function normalizeLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (!t || t === "und" || t === "undefined" || t === "unknown" || t === "zxx" || t === "mis") return null;
  const candidates = [t, t.replace(/\s*[([].*$/, "").trim(), t.split(/[-_]/)[0]];
  for (const c of candidates) {
    const hit = LOOKUP.get(c);
    if (hit) return hit;
  }
  return /^[a-z]{3}$/.test(t) ? t : null;
}

/**
 * Only languages the app knows ("en", "English", "fr", "pt-BR" → "por"); null for anything else. Unlike
 * normalizeLanguage, an unknown three-letter word ("sdh", "web") is NOT taken as a language (docs/25 step 2: SRT names).
 */
export function knownLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  return LOOKUP.get(t) ?? LOOKUP.get(t.split(/[-_]/)[0]) ?? null;
}

/** Every language the app knows, as [code, English name], sorted by name (the language lists). */
export function knownLanguages(): [string, string][] {
  return Object.entries(NAMES).sort((a, b) => a[1].localeCompare(b[1]));
}

export function languageName(code: string | null): string | null {
  if (!code) return null;
  return NAMES[code] ?? code;
}
