/**
 * Lectura de archivos CSV de bancos: delimitador automático, comillas, codificación,
 * fechas en varios formatos e importes con signo o en columnas cargo/abono. Sin float.
 */
import type { Cents } from "./money";
import { isISODate } from "./dates";

/** UTF-8 si es válido; si no, Windows-1252 (exportaciones de Excel en español). */
export function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const text = utf8.includes("�") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
  return text.replace(/^﻿/, "");
}

export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 10).join("\n");
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestCount = -1;
  for (const d of candidates) {
    const count = sample.split(d).length - 1;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/** RFC 4180: comillas dobles, comillas escapadas ("") y saltos de línea dentro de comillas. */
export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some((f) => f !== ""));
}

/** Primera fila con al menos 3 celdas con texto (los bancos suelen poner títulos arriba). */
export function guessHeaderRow(rows: string[][]): number {
  const i = rows.findIndex((r) => r.filter((c) => c && !/^[\d.,$\-\s/()]+$/.test(c)).length >= 3);
  return i < 0 ? 0 : i;
}

export type DateFormat = "DD/MM/YYYY" | "YYYY-MM-DD" | "MM/DD/YYYY";

const MONTHS: Record<string, number> = {
  ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
};

/** Devuelve "YYYY-MM-DD" o null. Acepta / - . como separador, años de 2 dígitos y meses en texto ("08-nov-2026"). */
export function parseDate(raw: string, format: DateFormat): string | null {
  const s = raw.trim().toLowerCase().replace(/\s+\d{1,2}:\d{2}(:\d{2})?.*$/, "");
  let y: number, m: number, d: number;
  const named = s.match(/^(\d{1,2})[\s\-/.]+([a-záé]{3,})\.?[\s\-/.]+(\d{2,4})$/);
  if (named) {
    d = Number(named[1]);
    m = MONTHS[named[2]!.normalize("NFD").replace(/[̀-ͯ]/g, "").slice(0, 3)] ?? 0;
    y = Number(named[3]);
  } else {
    const parts = s.split(/[\-/.]/).map(Number);
    if (parts.length !== 3 || parts.some((p) => !Number.isInteger(p))) return null;
    if (format === "YYYY-MM-DD") [y, m, d] = parts as [number, number, number];
    else if (format === "DD/MM/YYYY") [d, m, y] = parts as [number, number, number];
    else [m, d, y] = parts as [number, number, number];
  }
  if (y < 100) y += 2000;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isISODate(iso) ? iso : null;
}

/**
 * Importe de banco → centavos con signo. Acepta "$1,234.56", "-1,234.56", "(1,234.56)", "1.234,56" (coma decimal),
 * "1,234.56 CR"/"DB" y "+$5.00". Vacío → null.
 */
export function parseAmount(raw: string, decimal: "." | "," = "."): Cents | null {
  let s = raw.trim().toUpperCase();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (/\s*(DB|CARGO)$/.test(s)) {
    negative = true;
    s = s.replace(/\s*(DB|CARGO)$/, "");
  }
  s = s.replace(/\s*(CR|ABONO)$/, "");
  s = s.replace(/MXN|\$|\s/g, "");
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  const thousands = decimal === "." ? "," : ".";
  s = s.split(thousands).join("");
  if (decimal === ",") s = s.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [i, f = ""] = s.split(".");
  const cents = Number(i) * 100 + Number(f.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

export interface CsvMapping {
  headerRow: number;
  dateCol: number;
  descCol: number;
  /** Una columna con signo… */
  amountCol: number | null;
  /** …o dos columnas: cargos (salidas) y abonos (entradas). */
  debitCol: number | null;
  creditCol: number | null;
  dateFormat: DateFormat;
  decimal: "." | ",";
  /** En una sola columna: ¿un número positivo es un cargo (sale dinero) o un abono (entra)? */
  positiveIs: "abono" | "cargo";
}

/** Intenta adivinar las columnas por el nombre del encabezado. */
export function guessMapping(header: string[]): Partial<CsvMapping> {
  const norm = header.map((h) => h.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""));
  const find = (re: RegExp) => {
    const i = norm.findIndex((h) => re.test(h));
    return i < 0 ? null : i;
  };
  const debitCol = find(/cargo|retiro|debito|debe|salida|withdraw|debit/);
  const creditCol = find(/abono|deposito|haber|entrada|credit/);
  return {
    dateCol: find(/fecha|date|dia/) ?? 0,
    descCol: find(/descrip|concepto|detalle|movimiento|referencia|comercio|description/) ?? 1,
    amountCol: debitCol !== null && creditCol !== null ? null : (find(/importe|monto|cantidad|amount|valor|total/) ?? null),
    debitCol: debitCol !== null && creditCol !== null ? debitCol : null,
    creditCol: debitCol !== null && creditCol !== null ? creditCol : null,
  };
}

export interface ParsedRow {
  idx: number;
  raw: string[];
  date: string | null;
  description: string;
  /** + entra a la cuenta, − sale. */
  amountCents: Cents | null;
  error: string | null;
}

export function applyMapping(rows: string[][], m: CsvMapping): ParsedRow[] {
  return rows.slice(m.headerRow + 1).map((raw, i) => {
    const cell = (c: number | null) => (c === null ? "" : (raw[c] ?? ""));
    const date = parseDate(cell(m.dateCol), m.dateFormat);
    const description = cell(m.descCol).replace(/\s+/g, " ").trim();
    let amount: Cents | null = null;
    if (m.amountCol !== null) {
      const v = parseAmount(cell(m.amountCol), m.decimal);
      amount = v === null ? null : m.positiveIs === "abono" ? v : -v;
    } else {
      const debit = parseAmount(cell(m.debitCol), m.decimal);
      const credit = parseAmount(cell(m.creditCol), m.decimal);
      if (debit !== null && debit !== 0) amount = -Math.abs(debit);
      else if (credit !== null && credit !== 0) amount = Math.abs(credit);
    }
    const error = !date ? "Fecha no reconocida" : amount === null ? "Importe no reconocido" : amount === 0 ? "Importe en cero" : !description ? "Sin descripción" : null;
    return { idx: i, raw, date, description, amountCents: amount, error };
  });
}

// ───────── Categorías sugeridas ─────────

export function descriptionKey(desc: string): string {
  return desc
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\b(pp|paypal|dlocal|d local|clip mx|merpago|mercado pago|conekta|stripe)\b\*?/g, " ")
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 2)
    .join(" ");
}

const KEYWORDS: [RegExp, string][] = [
  [/spotify|youtube|netflix|icloud|apple\.com\/bill|game ?pass|xbox|crunchyroll|disney|hbo|max\b|prime video|claude|openai|chatgpt/i, "Suscripciones"],
  [/\bcfe\b|telmex|izzi|totalplay|megacable|telcel|at&t|movistar|agua|gas natural/i, "Servicios"],
  [/uber(?! ?eats)|didi(?! ?food)|metro|metrobus|gasolin|pemex|oxxo gas|autob|estacionamiento|caseta/i, "Transporte"],
  [/rappi|didi ?food|uber ?eats|restaur|abarrotes|superama|walmart|soriana|chedraui|la comer|bodega aurrera/i, "Alimentación"],
  [/farmacia|doctor|hospital|laboratorio/i, "Salud"],
  [/cinepolis|cinemex|steam|playstation|nintendo|ticketmaster|eneba/i, "Entretenimiento"],
];

/**
 * Categoría sugerida: primero tu historial (misma "clave" de descripción), luego palabras conocidas.
 * Devuelve el NOMBRE de la categoría (el servicio lo resuelve a id).
 */
export function suggestCategory(desc: string, history: ReadonlyMap<string, string>): string | null {
  const fromHistory = history.get(descriptionKey(desc));
  if (fromHistory) return fromHistory;
  for (const [re, name] of KEYWORDS) if (re.test(desc)) return name;
  return null;
}
