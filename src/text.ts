// Text-Helfer: Normalisierung für die Suche und deutsche Zahlwörter für Voice.
// Prinzip: Zahlen, Preise und Daten liefert der Code fertig ausgeschrieben – nie das Sprachmodell.

const STOPWORDS = new Set([
  "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "und", "oder",
  "fur", "mit", "von", "zu", "zum", "zur", "im", "in", "an", "auf", "bei", "bis", "ich", "wir", "sie",
  "brauche", "suche", "habe", "haben", "ist", "sind", "was", "wie", "gibt", "es", "noch", "bitte",
  "mal", "kann", "konnen", "fuer", "ab", "pro", "je",
]);

/** Kleinbuchstaben, Umlaute falten, Satzzeichen entfernen. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sehr leichter deutscher Stemmer – reicht für Plural/Flexion ("Platten" → "platt"). */
export function stem(token: string): string {
  if (/^[a-z]-?\d+$/.test(token) || /\d/.test(token)) return token; // Artikelnummern, Maße
  for (const suffix of ["ungen", "ern", "en", "er", "es", "e", "n", "s"]) {
    if (token.length - suffix.length >= 4 && token.endsWith(suffix)) return token.slice(0, -suffix.length);
  }
  return token;
}

/** Tokens für BM25: normalisiert, ohne Stoppwörter, gestemmt. Artikelnummern bleiben ganz ("a-1042"). */
export function tokenize(text: string): string[] {
  return normalize(text)
    .split(" ")
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stem);
}

const ONES = ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun",
  "zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
const TENS = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];

/** Ganze Zahl 0–999 999 als deutsches Zahlwort ("einhundertzwanzig"). */
export function numberToGerman(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999) throw new RangeError(`Nicht unterstützt: ${n}`);
  if (n === 0) return "null";
  // "final" = steht am Ende der Zahl → 1 heißt "eins"; als Multiplikator ("eintausend") → "ein".
  const under100 = (x: number, final: boolean): string => {
    if (x === 0) return "";
    if (x === 1) return final ? "eins" : "ein";
    if (x < 20) return ONES[x]!;
    const t = Math.floor(x / 10), o = x % 10;
    return o === 0 ? TENS[t]! : `${o === 1 ? "ein" : ONES[o]}und${TENS[t]}`;
  };
  const under1000 = (x: number, final: boolean): string => {
    const h = Math.floor(x / 100), r = x % 100;
    const head = h > 0 ? `${h === 1 ? "ein" : ONES[h]}hundert` : "";
    return head + under100(r, final);
  };
  const thousands = Math.floor(n / 1000), rest = n % 1000;
  const head = thousands > 0 ? `${under1000(thousands, false)}tausend` : "";
  return head + (rest > 0 ? under1000(rest, true) : "");
}

/** Betrag in Euro als Zahl → "4,20 €" (Anzeige) und "vier Euro zwanzig" (zum Vorlesen). */
export function formatEuro(amount: number): { text: string; spoken: string } {
  const cents = Math.round(amount * 100);
  const euros = Math.floor(cents / 100), rest = cents % 100;
  const text = `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  const euroWords = euros === 1 ? "ein Euro" : `${numberToGerman(euros)} Euro`;
  const spoken = rest === 0 ? euroWords : `${euroWords} ${numberToGerman(rest)}`;
  return { text, spoken };
}

/** Artikelnummer normalisieren: "a1042", "A 1042", "a-1042" → "A-1042". */
export function normalizeArticleNo(raw: string): string | null {
  const m = raw.trim().toUpperCase().match(/^A[\s-]?(\d{4})$/);
  return m ? `A-${m[1]}` : null;
}
