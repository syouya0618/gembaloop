/** Small RFC 4180 CSV reader (comma, semicolon or tab separated; quoted fields; CRLF/LF). */

export type CsvErrorCode = "empty" | "unterminated_quote" | "too_many_rows" | "too_many_columns";

export class CsvError extends Error {
  readonly code: CsvErrorCode;
  readonly line: number | undefined;

  constructor(code: CsvErrorCode, line?: number) {
    super(code);
    this.name = "CsvError";
    this.code = code;
    this.line = line;
  }
}

export interface ParsedCsv {
  delimiter: "," | ";" | "\t";
  header: string[];
  /** Data rows with their 1-based line number in the file (header = line 1). */
  rows: { line: number; cells: string[] }[];
}

export interface CsvLimits {
  maxRows: number;
  maxColumns: number;
}

export const DEFAULT_CSV_LIMITS: CsvLimits = { maxRows: 5000, maxColumns: 50 };

export function detectDelimiter(firstLine: string): "," | ";" | "\t" {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "," || ch === ";" || ch === "\t")) counts[ch] += 1;
  }
  if (counts["\t"] > counts[","] && counts["\t"] >= counts[";"]) return "\t";
  if (counts[";"] > counts[","]) return ";";
  return ",";
}

export function parseCsv(input: string, limits: CsvLimits = DEFAULT_CSV_LIMITS): ParsedCsv {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (!text.trim()) throw new CsvError("empty");
  const firstBreak = text.search(/\r?\n/);
  const delimiter = detectDelimiter(firstBreak === -1 ? text : text.slice(0, firstBreak));

  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let i = 0;
  const pushRecord = () => {
    cells.push(cell);
    cell = "";
    if (cells.length > limits.maxColumns) throw new CsvError("too_many_columns", recordLine);
    if (!(cells.length === 1 && cells[0] === "")) {
      records.push({ line: recordLine, cells });
      if (records.length > limits.maxRows + 1) throw new CsvError("too_many_rows", recordLine);
    }
    cells = [];
  };
  while (i < text.length) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      if (ch === "\n") line += 1;
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell === "") {
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      cells.push(cell);
      cell = "";
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      pushRecord();
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      i += 1;
      line += 1;
      recordLine = line;
      continue;
    }
    cell += ch;
    i += 1;
  }
  if (quoted) throw new CsvError("unterminated_quote", recordLine);
  if (cell !== "" || cells.length > 0) pushRecord();
  const [header, ...rows] = records;
  if (!header) throw new CsvError("empty");
  return { delimiter, header: header.cells.map((h) => h.trim()), rows };
}
