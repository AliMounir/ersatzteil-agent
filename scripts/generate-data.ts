// Erzeugt FIKTIVE Stammdaten (Ersatzteile, Staffelpreise, FAQ) deterministisch – gleicher Seed, gleiche Daten.
// Firma, Maschinen und Artikel sind frei erfunden.
import { mkdirSync, writeFileSync } from "node:fs";
import type { Part, FaqEntry } from "../src/data.ts";

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261113);
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
// Geldbeträge: auf ganze Cent (bzw. Zehntel) runden und durch eine GANZE Zahl teilen.
// Nicht "* 0.01" rechnen – 0.01 ist im Binärsystem nicht exakt darstellbar (→ 20.740000000000002).
const round = (x: number, decimals = 1) => {
  const f = 10 ** decimals;
  return Math.round(x * f) / f;
};

const MACHINES = [
  { id: "PS-3200", name: "Plattensäge PS-3200" },
  { id: "KS-200", name: "Kantenschleifer KS-200" },
  { id: "AB-80", name: "Acryl-Biegegerät AB-80" },
  { id: "CF-600", name: "CNC-Fräse CF-600" },
  { id: "BA-400", name: "Bohrautomat BA-400" },
] as const;

const PART_TYPES = [
  { type: "Spannbacke", text: "Spannbacke aus gehärtetem Stahl zum sicheren Fixieren von Werkstücken", base: 18 },
  { type: "Kugellager", text: "Rillenkugellager, beidseitig abgedichtet, wartungsfrei", base: 9 },
  { type: "Zahnriemen", text: "Zahnriemen für den Vorschubantrieb, verstärkt mit Glasfaser", base: 34 },
  { type: "Sägeblatt", text: "Hartmetall-Sägeblatt für Kunststoff- und Verbundplatten, splitterarmer Schnitt", base: 79 },
  { type: "Schleifband", text: "Schleifband für Kanten aus Acryl, Holz und Verbundwerkstoff", base: 12 },
  { type: "Absaugschlauch", text: "Flexibler Absaugschlauch, antistatisch, für Späne und Staub", base: 27 },
  { type: "Endschalter", text: "Mechanischer Endschalter zur Positionsbegrenzung der Achse", base: 22 },
  { type: "Näherungssensor", text: "Induktiver Näherungssensor M12 zur Referenzfahrt", base: 41 },
  { type: "Dichtungssatz", text: "Dichtungssatz für Pneumatikzylinder, ölbeständig", base: 15 },
  { type: "Kohlebürste", text: "Kohlebürsten-Paar für den Universalmotor", base: 8 },
  { type: "Luftfilter", text: "Ersatz-Luftfilter für die Wartungseinheit, 5 µm", base: 11 },
  { type: "Frässpindel-Spannzange", text: "Präzisions-Spannzange ER25 für die Frässpindel", base: 24 },
  { type: "Heizstab", text: "Heizstab zum Erwärmen von Acrylglas entlang der Biegekante", base: 56 },
  { type: "Anschlagschiene", text: "Aluminium-Anschlagschiene mit Skala für exakte Zuschnitte", base: 64 },
] as const;

const parts: Part[] = [];
let no = 1000;
const nextNo = () => `A-${(no++).toString()}`;

// Feste Artikel für die Evals (bewusst auch ein "Halter für dicke Acrylplatten" als A-1042).
const fixed: Part[] = [];

for (let i = 0; parts.length + fixed.length < 260; i++) {
  const articleNo = nextNo();
  if (articleNo === "A-1042") {
    fixed.push({
      articleNo,
      name: "Plattenhalter Acryl XL",
      description:
        "Halter für dicke Acrylplatten von 15 bis 40 mm Stärke, mit Gummieinlage gegen Kratzer. Passend für Biegegerät und Plattensäge.",
      machines: ["AB-80", "PS-3200"],
      priceTiers: [
        { minQty: 1, unitPrice: 5.1 },
        { minQty: 50, unitPrice: 4.6 },
        { minQty: 100, unitPrice: 4.2 },
      ],
      stock: 340,
      leadTimeDays: 2,
    });
    continue;
  }
  if (articleNo === "A-1077") {
    fixed.push({
      articleNo,
      name: "Plattenhalter Acryl S",
      description: "Halter für dünne Acrylplatten bis 8 mm Stärke. Nicht geeignet für dicke Platten.",
      machines: ["AB-80"],
      priceTiers: [
        { minQty: 1, unitPrice: 3.4 },
        { minQty: 100, unitPrice: 2.9 },
      ],
      stock: 0,
      leadTimeDays: 14,
    });
    continue;
  }
  const pt = pick(PART_TYPES);
  const machine = pick(MACHINES);
  const variant = pick(["Standard", "Pro", "HD", "Kompakt", "Plus"]);
  const base = round(pt.base * (0.7 + rand() * 0.9));
  parts.push({
    articleNo,
    name: `${pt.type} ${variant} für ${machine.name}`,
    description: `${pt.text}. Original-Ersatzteil für ${machine.name}.`,
    machines: [machine.id],
    priceTiers: [
      { minQty: 1, unitPrice: round(base, 2) },
      { minQty: 25, unitPrice: round(base * 0.93, 2) },
      { minQty: 100, unitPrice: round(base * 0.85, 2) },
    ],
    stock: rand() < 0.15 ? 0 : Math.floor(rand() * 400),
    leadTimeDays: pick([1, 2, 3, 5, 10, 21]),
  });
}

const allParts = [...fixed, ...parts].sort((a, b) => a.articleNo.localeCompare(b.articleNo));

const faq: FaqEntry[] = [
  { id: "faq-versand", question: "Wie hoch sind die Versandkosten?", answer: "Innerhalb Deutschlands versenden wir ab 150 Euro Warenwert versandkostenfrei, darunter kostet der Versand pauschal 9,90 Euro." },
  { id: "faq-express", question: "Gibt es Expressversand?", answer: "Ja, Expressversand am nächsten Werktag ist bei Bestellung bis 12 Uhr für 24,90 Euro möglich, sofern der Artikel auf Lager ist." },
  { id: "faq-zeiten", question: "Wann ist der Ersatzteilservice erreichbar?", answer: "Der Ersatzteilservice ist Montag bis Freitag von 7:30 bis 16:30 Uhr erreichbar." },
  { id: "faq-rueckgabe", question: "Kann ich Ersatzteile zurückgeben?", answer: "Unbenutzte Ersatzteile in Originalverpackung können innerhalb von 30 Tagen zurückgegeben werden. Sonderanfertigungen sind ausgeschlossen." },
  { id: "faq-zahlung", question: "Welche Zahlungsarten gibt es?", answer: "Gewerbliche Kunden zahlen auf Rechnung mit 14 Tagen Zahlungsziel. Neukunden zahlen die erste Bestellung per Vorkasse." },
  { id: "faq-montage", question: "Bieten Sie Montage an?", answer: "Ja, unser Servicetechniker montiert Ersatzteile vor Ort. Termine vereinbaren wir über einen Rückruf." },
  { id: "faq-garantie", question: "Wie lange gilt die Gewährleistung?", answer: "Für Original-Ersatzteile gilt eine Gewährleistung von 12 Monaten ab Lieferung." },
  { id: "faq-zeichnung", question: "Kann ich ein Teil nach Zeichnung anfragen?", answer: "Sonderteile nach Zeichnung bieten wir auf Anfrage an. Dafür nehmen wir einen Rückrufwunsch auf und ein Techniker meldet sich." },
];

mkdirSync("data", { recursive: true });
writeFileSync("data/parts.json", JSON.stringify(allParts, null, 2));
writeFileSync("data/faq.json", JSON.stringify(faq, null, 2));
console.log(`Fiktive Daten erzeugt: ${allParts.length} Artikel, ${faq.length} FAQ-Einträge → data/`);
