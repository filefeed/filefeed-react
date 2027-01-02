import Papa from "papaparse";
import { describe, it, expect, vi } from "vitest";
import * as XLSX from "xlsx";
import { detectDelimiter, detectMetadataRow, gridToImportedData, parseCSV, parseExcel } from "./fileParsing";

const original = Papa.parse;

const file = (content: BlobPart, name = "data.csv") => new File([content], name);
const csv = (content: BlobPart, maxRows?: number, options?: Parameters<typeof parseCSV>[2]) =>
  parseCSV(file(content), maxRows, options);

function xlsx(aoa: unknown[][], edit?: (ws: XLSX.WorkSheet, wb: XLSX.WorkBook) => void, bookType: XLSX.BookType = "xlsx") {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Data");
  edit?.(ws, wb);
  return file(XLSX.write(wb, { type: "array", bookType }), `data.${bookType}`);
}

/** One byte per character, as a Windows-1252 or Windows-1250 program writes it. */
const bytes = (s: string, extra: Record<string, number> = {}) =>
  Uint8Array.from([...s].map((c) => extra[c] ?? c.charCodeAt(0)));

describe("parseCSV", () => {
  it("reads headers and rows, trimming both", async () => {
    const r = await csv(" Name , Email\n Ann , ann@x.com \nBob,bob@x.com\n");
    expect(r).toMatchObject({ headers: ["Name", "Email"], fileType: "csv", fileName: "data.csv" });
    expect(r.rows).toEqual([{ Name: "Ann", Email: "ann@x.com" }, { Name: "Bob", Email: "bob@x.com" }]);
  });

  it.each([[";"], ["\t"], ["|"]])("detects %j as the delimiter", async (d) => {
    const r = await csv([["a", "b"], ["1", "2"], ["3", "4"]].map((x) => x.join(d)).join("\n"));
    expect(r.rows).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
  });

  it.each([
    ["two columns and one row", "a;b\n1;2\n\n"],
    ["decimal commas", "a;b\n1,5;2,5\n3,5;4,5\n"],
    ["a title above the header", "Report\na;b\n1;2\n"],
    ["commas inside text", "a;b\nx, y, z;2\nq, w, e;2\n"],
  ])("detects a semicolon with %s", async (_, text) => {
    expect(detectDelimiter(text)).toBe(";");
  });

  it.each([
    ["semicolons", 'Name,"Tags (a; b; c)"\nAnn,"x; y; z"\n', "Tags (a; b; c)", "x; y; z"],
    ["pipes, the last one before the quote", 'Name,"Yes|No|"\nAnn,x\n', "Yes|No|", "x"],
    ["pipes at both ends", 'Name,"|Yes|No|"\nAnn,"|x|y|"\n', "|Yes|No|", "|x|y|"],
    ["tabs", 'Name,"a\tb\tc"\nAnn,"x\ty\tz"\n', "a\tb\tc", "x\ty\tz"],
    ["escaped quotes", 'Name,"Tags ""a; b; c"""\nAnn,"""x""; y; z"\n', 'Tags "a; b; c"', '"x"; y; z'],
    ["a line break", 'Name,"a; b; c"\nAnn,"x; y; z\nq; r; s"\n', "a; b; c", "x; y; z\nq; r; s"],
    ["spaces after the quote", 'Name,"a; b; c" \r\nAnn,"x; y; z"  \r\n', "a; b; c", "x; y; z"],
  ])("does not split a quoted cell with %s", async (_, text, header, value) => {
    const r = await csv(text);
    expect(r.headers).toEqual(["Name", header]);
    expect(r.rows).toEqual([{ Name: "Ann", [header]: value }]);
  });

  it("looks at a quoted cell whose line breaks go past the rows that are counted", () => {
    const text = `Name,"Tags (a; b; c)"\n${'Ann,"x; y; z"\n'.repeat(20)}Bob,"${"u; v; w\n".repeat(20)}"\n`;
    expect(detectDelimiter(text)).toBe(",");
  });

  it("looks at a quoted cell in the last of the rows that are counted, with Windows line ends", () => {
    const text = `Name,Tags (a; b; c)\r\n${"Ann,x; y; z\r\n".repeat(23)}Bob,"x; y; z"\r\n`;
    expect(detectDelimiter(text)).toBe(",");
  });

  // A cell is quoted only under its own delimiter. Its line breaks must not make rows for another one.
  it.each([["\r\n"], ["\r"]])("is not misled by lines in a quoted cell that hold another delimiter, with %j as the line end", (end) => {
    const file = (...rows: string[]) => rows.map((row) => row + end).join("");
    const cities = ['"Boston, MA\nAustin, TX"', '"Reno, NV\nMiami, FL"'];
    expect(detectDelimiter(file("Name;City, State", `Ann;${cities[0]}`, `Bob;${cities[1]}`))).toBe(";");
    expect(
      detectDelimiter(file("Report", "Name;Email;City, State", `Ann;a@x.com;${cities[0]}`, `Bob;b@x.com;${cities[1]}`), ["Name", "Email"])
    ).toBe(";");
    const tags = ["Ann", "Bob", "Cid"].map((name) => `${name},1,"size; L\ncolor; red\nfit; slim"`);
    expect(detectDelimiter(file("Report", "Name,Id,Tags", ...tags), ["Name"])).toBe(",");
    // A script that adds a row can end it with LF, and a blank line can follow.
    const added = `${file("Name;City, State", `Ann;${cities[0]}`)}Bob;Reno, NV\n`;
    expect(detectDelimiter(added)).toBe(";");
    expect(detectDelimiter(`${added}\n`)).toBe(";");
    const header = file("Name;City, State");
    expect(detectDelimiter(`${header}${file(`Ann;${cities[0]}`).repeat(23)}Bob;Reno, NV\n\n`)).toBe(";");
  });

  it("looks at no row after the ones that are counted, with Windows line ends", () => {
    expect(detectDelimiter(`Name;City\r\n${"Ann;NY\r\n".repeat(26)}${"a,b\r\n".repeat(60)}`)).toBe(";");
    expect(detectDelimiter(`Name,"Tags (a; b; c)"\r\n${'Ann,"x; y; z"\r\n'.repeat(27)}5" pipe,z\r\n`)).toBe(",");
  });

  it("finds the delimiter of a file with CR line ends and another delimiter in most rows", () => {
    expect(detectDelimiter("Notes, x|P\rA,b,c|1\rB,c,d|2\r")).toBe("|");
  });

  // All of these are read right when no quote is looked at. A rule about quotes must not change that.
  it.each([
    ["a comma in a name", "|", 'Last, First|Address\nSmith, Ann|"1 Main St, Boston, MA"\nJones, Bob|"2 Elm St, Austin, TX"\n'],
    ["decimal commas", ";", 'Price, EUR;Item\n1,50;"Pipe 3/4"", steel"\n2,75;"Pipe 1/2"", brass"\n'],
    ["decimal commas in two columns", ";", 'Länge, mm;Breite, mm;Text\n1,5;2,5;"Schraube, M8"\n1,7;2,8;"Mutter, M8"\n'],
    ["a title with a comma", ";", 'Report, 2024\n"Amount";"Customer"\n1,50;"Smith, Ann"\n2,75;"Jones, Bob"\n'],
    ["a quote mark as the unit in a header", "\t", 'No\tSize, "\tName\n1\t5"\tSmith, Ann\n2\t6"\tJones, Bob\n'],
    ["a quote mark at the end of the header", "\t", 'No\tSize, "\n1\t5"\n2\t6"\n'],
    ["the same and a comma in every row", ";", 'No;Name;Size, "\n1;Smith, Ann;5"\n2;Jones, Bob;6"\n'],
    ["the same and one row", ";", 'No;Name;Size, "\n1;Smith, Ann;5"\n'],
    ["a quote mark as the unit in two headers", "\t", 'No\tWidth, "\tHeight, "\n1\t5\t6\n2\t7\t8\n'],
    ["quote marks in text without quotes around it", "\t", 'Id\tText\n1\tThe film "Jaws," 1975\n2\tPipe 6"\n'],
  ])("keeps the real delimiter with %s", (_, d, text) => {
    expect(detectDelimiter(text)).toBe(d);
  });

  it.each([
    [",", "another delimiter", 'Name, "Tags (a; b; c)"\nAnn, "x; y; z"\n'],
    ["|", "another delimiter next to the quotes", 'Name| "Tags;"\nAnn| ";x;y;"\n'],
  ])("detects %j when a space stands before a quoted cell with %s", (d, _, text) => {
    expect(detectDelimiter(text)).toBe(d);
  });

  describe("when two delimiters split the rows equally well", () => {
    const TAGS = "Name,Tags (a; b; c)\nAnn,x; y; z\n";
    const PIPES = "Name,Yes|No|Maybe\nAnn,a|b|c\n";

    it.each([
      ["semicolons", TAGS, "Tags (a; b; c)", "x; y; z"],
      ["pipes", PIPES, "Yes|No|Maybe", "a|b|c"],
    ])("does not split text with %s when the header fits the names of the columns", async (_, text, header, value) => {
      const r = await csv(text, undefined, { columnNames: ["Name", header] });
      expect(r.headers).toEqual(["Name", header]);
      expect(r.rows).toEqual([{ Name: "Ann", [header]: value }]);
    });

    it.each([
      ["no names", undefined],
      ["names that no header cell fits", ["Email", "Phone", "", "#"]],
    ])("takes the one with more columns with %s", async (_, columnNames) => {
      expect((await csv(TAGS, undefined, { columnNames })).headers).toEqual(["Name,Tags (a", "b", "c)"]);
      expect((await csv(PIPES, undefined, { columnNames })).headers).toEqual(["Name,Yes", "No", "Maybe"]);
    });

    it.each([
      [",", "one name that fits, in other letters", TAGS, ["NAME", "Email"]],
      [",", "a title above the header", `Staff list\n${TAGS}`, ["Name"]],
      [";", "as many names on both sides", "Name,City;Email;Phone\nAnn,Oslo;x;1\n", ["Name", "Email"]],
      [";", "decimal commas and as many columns", "Item;Price, EUR\nPipe;1,50\n", ["Item", "Price, EUR"]],
      [";", "a name in a row that is not the header", "Nr;Naam;Keuze, alle\n1;Ann;post, phone\n", ["Email", "Phone"]],
      [";", "a delimiter at the end of each row but the header", "Name;Contact by\nAnn;email, phone;\nBob;post, mail;\n", ["Name", "Contact by", "Phone"]],
      [";", "the same and a header that fits nothing", "Id;Choice\n1;email, phone;\n2;post, phone;\n", ["Phone"]],
      [";", "an empty cell in the header", "Nr;X;Keuze, \n1;2;a, b\n", ["", " "]],
    ])("takes %j with %s", (d, _, text, names) => {
      expect(detectDelimiter(text, names)).toBe(d);
    });

    it("does not let the names win over a better split or a quoted cell", () => {
      expect(detectDelimiter("Name,a;b\n1;2\n3;4\n", ["Name"])).toBe(";");
      expect(detectDelimiter('Id,"Name; Email; Phone"\n1,"x; y; z"\n', ["Email"])).toBe(",");
    });
  });

  describe.each([[";"], ["\t"], ["|"]])("with %j as the delimiter", (d) => {
    it.each([
      ["commas", "x, y, z"],
      ["commas at both ends", ",x,y,"],
      ["the delimiter itself", `x${d}y`],
      ["a comma, the delimiter and a line break", `x, y${d}\nz`],
    ])("reads quoted cells with %s", async (_, value) => {
      const text = [["Name", `"Tags ${value}"`], ["Ann", `"${value}"`], [`"${value}"`, "Bob"]].map((x) => x.join(d)).join("\n");
      const r = await csv(text);
      expect(r.headers).toEqual(["Name", `Tags ${value}`]);
      expect(r.rows.map((x) => Object.values(x))).toEqual([["Ann", value], [value, "Bob"]]);
    });

    it("is not misled by a title in quotes or an inch mark", async () => {
      const r = await csv(`"Report, ${d} 2024"\nName${d}Width 5"\nAnn${d}"1, 2, 3"\n`, undefined, { headerRow: 2 });
      expect(r.rows).toEqual([{ Name: "Ann", 'Width 5"': "1, 2, 3" }]);
    });
  });

  it("keeps quoted commas, quotes and line breaks", async () => {
    const r = await csv('a,b\r\n"x, y","say ""hi""\nthere"\r\n');
    expect(r.rows).toEqual([{ a: "x, y", b: 'say "hi"\nthere' }]);
  });

  describe("with two kinds of line end", () => {
    const ROWS = [{ a: "1", b: "2" }, { a: "3", b: "4" }, { a: "5", b: "6" }];

    it.each([[","], [";"], ["\t"], ["|"]])("reads the rows with %j as the delimiter", async (d) => {
      const [header, ...rows] = ["a,b", "1,2", "3,4", "5,6"].map((row) => row.replace(",", d));
      for (const text of [`${header}\r\n${rows.join("\n")}\n`, `${header}\n${rows.join("\r\n")}`, `${header}\r${rows.join("\n")}\n`]) {
        expect(await csv(text)).toMatchObject({ headers: ["a", "b"], rows: ROWS });
      }
    });

    it.each([
      [";", "decimal commas", "a;b\r\n2,5;1\n2,5;1\n"],
      ["|", "commas in the header and a quoted cell in each row", 'c, d|c, d\r\n"3"|1\n"3"|1\n'],
    ])("finds %j as the delimiter with %s", (d, _, text) => {
      expect(detectDelimiter(text)).toBe(d);
    });

    it("reads one column", async () => {
      const r = await csv("Email\r\na@x.com\nb@x.com\n");
      expect(r).toMatchObject({ headers: ["Email"], rows: [{ Email: "a@x.com" }, { Email: "b@x.com" }] });
    });

    it("keeps the line break in a quoted cell as it is", async () => {
      const r = await csv('a,b\r\n"1\r\nx",2\n"3\ny","4\r\n"\n');
      expect(r.rows).toEqual([{ a: "1\r\nx", b: "2" }, { a: "3\ny", b: "4" }]);
    });

    it("keeps a CR with no LF after it in its cell", async () => {
      expect((await csv("a,b\nMain St\r5,2\r\n3,4\n")).rows).toEqual([{ a: "Main St\r5", b: "2" }, { a: "3", b: "4" }]);
      expect(await csv("a\rb,c\r\n1,2\r\n3,4\r\n")).toMatchObject({ headers: ["a\rb", "c"], rows: [{ c: "2" }, { c: "4" }] });
    });

    it("gives the right row number for a stray quote", async () => {
      await expect(csv('a,b\r\n1,2\n3,4\n"5"x,6\n')).rejects.toThrow("quote near row 4.");
    });
  });

  it("reads one column", async () => {
    expect((await csv("Email\na@x.com\nb@x.com")).rows).toHaveLength(2);
  });

  it("strips a byte order mark", async () => {
    expect((await csv("\ufeffName\nAnn")).headers).toEqual(["Name"]);
  });

  it("reads UTF-8 with few accents, which statistical detection gets wrong", async () => {
    const r = await csv("Name,City\n" + "Ann,Oslo\n".repeat(200) + "José,Čačak\n");
    expect(r.rows[r.rows.length - 1]).toEqual({ Name: "José", City: "Čačak" });
  });

  it("reads UTF-8 whose first accent comes late in a large file", async () => {
    const r = await csv("Name,City\n" + "Ann Example,Springfield\n".repeat(60000) + "Zoë,Köln\n");
    expect(r.rows).toHaveLength(60001);
    expect(r.rows[r.rows.length - 1]).toEqual({ Name: "Zoë", City: "Köln" });
  });

  it("reads Windows-1252", async () => {
    const r = await csv(bytes("Name,City\nJosé,Málaga\nRené,Zürich\nFrançois,Orléans\n"));
    expect(r.rows.map((x) => x.Name)).toEqual(["José", "René", "François"]);
  });

  it.each([
    ["Cyrillic", "Имя,Город\nИван Петров,Москва\nАнна Иванова,Казань\n", (c: number) => (c >= 0x410 && c <= 0x44f ? c - 0x350 : c)],
    ["Greek", "Όνομα,Πόλη\nΓιώργος,Αθήνα\nΜαρία,Πάτρα\n", (c: number) => (c === 0x38c ? 0xbc : c >= 0x388 && c <= 0x3ce ? c - 0x2d0 : c)],
  ])("reads older %s files", async (_, text, toByte) => {
    const r = await csv(Uint8Array.from([...text].map((c) => toByte(c.charCodeAt(0)))));
    expect(r.rows).toHaveLength(2);
    expect([r.headers.join(), ...r.rows.map((x) => Object.values(x).join())].join("\n") + "\n").toBe(text);
  });

  // How Windows programs in Central Europe write these letters.
  const cp1250 = {
    š: 0x9a, Š: 0x8a, ž: 0x9e, Ž: 0x8e, č: 0xe8, Č: 0xc8, ć: 0xe6, đ: 0xf0, Đ: 0xd0, ł: 0xb3, ą: 0xb9, ż: 0xbf,
    ś: 0x9c, ę: 0xea, ń: 0xf1, ř: 0xf8, ě: 0xec, ů: 0xf9, ő: 0xf5, ű: 0xfb,
  };
  it.each([
    ["Serbian", ["Živković", "Đorđević", "Čačak", "Petrović"]],
    ["one Serbian name", ["Nikolić"]],
    ["Polish", ["Michał", "Wałęsa", "Jabłoński", "Józef"]],
    ["Czech", ["Dvořák", "Němec", "Žižka", "Růžička"]],
    ["Hungarian", ["Kővári", "Szűcs", "Erdős", "Németh"]],
  ])("reads Windows-1250: %s", async (_, names) => {
    const r = await csv(bytes(`Name,Id\n${names.map((n) => `${n},1`).join("\n")}\n`, cp1250));
    expect(r.rows.map((x) => x.Name)).toEqual(names);
  });

  it.each([
    ["French", ["Hélène", "François", "Noël", "pièce", "poète", "août"]],
    ["French with a Slavic name", ["Hélène", "Élodie \u017dak", "Mu\u00f1oz"]],
    ["Danish", ["Søren", "Kjærgaard", "Åse", "træ", "knæ"]],
    ["Spanish", ["Muñoz", "¿Qué?", "Peña"]],
    ["Portuguese", ["João", "ações", "põe", "Conceição"]],
    ["Italian", ["caffè", "così", "città", "più"]],
    ["German", ["Müller", "Größe", "Jörg", "5 m³"]],
  ])("does not mistake Windows-1252 for it: %s", async (_, words) => {
    const r = await csv(bytes(`Name,Id\n${words.map((n) => `${n},1`).join("\n")}\n`, { "\u017d": 0x8e }));
    // Some versions of Node decode 0x8E as a control character. Browsers do not.
    expect(r.rows.map((x) => String(x.Name).replace("\u008e", "\u017d"))).toEqual(words);
  });

  it.each([["utf-16le", false], ["utf-16be", true]])("reads %s with a mark, as Excel exports it", async (_, big) => {
    const s = "\ufeffName\tCity\nJosé\tNiš\n";
    const buf = new DataView(new ArrayBuffer(s.length * 2));
    [...s].forEach((c, i) => buf.setUint16(i * 2, c.charCodeAt(0), !big));
    expect((await csv(buf.buffer as ArrayBuffer)).rows).toEqual([{ Name: "José", City: "Niš" }]);
  });

  it("drops blank rows, including ones made only of commas", async () => {
    expect((await csv("\n\na,b\n1,2\n,\n  , \n\n3,4\n,,\n")).rows).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
  });

  it("renames repeated headers without clashing with real ones", async () => {
    const r = await csv("Name,Name,Name_2\n1,2,3");
    expect(r.headers).toEqual(["Name", "Name_2", "Name_2_2"]);
    expect(Object.values(r.rows[0])).toEqual(["1", "2", "3"]);
  });

  it("keeps data in columns without a header and ignores empty ones", async () => {
    const r = await csv("a,,b,\n1,x,2,\n3,,4,,extra");
    expect(r.headers).toEqual(["a", "Column 2", "b", "Column 5"]);
    expect(r.rows[1]).toEqual({ a: "3", "Column 2": "", b: "4", "Column 5": "extra" });
  });

  it("fills short rows with blanks", async () => {
    expect((await csv("a,b,c\n1\n1,2,3")).rows[0]).toEqual({ a: "1", b: "", c: "" });
  });

  it("counts skipRows from the first row of the file", async () => {
    const r = await csv("Report 2024,\na,b\nhelp text,x\n1,2\n", undefined, { skipRows: [1, 3] });
    expect(r).toMatchObject({ headers: ["a", "b"], rows: [{ a: "1", b: "2" }] });
  });

  it("explains empty files, header-only files, too many rows and broken quotes", async () => {
    await expect(csv("")).rejects.toThrow("The file is empty.");
    await expect(csv("\n , \n")).rejects.toThrow("The file is empty.");
    await expect(csv("a,b\n")).rejects.toThrow("no rows of data");
    await expect(csv("a\n1\n2\n3", 2)).rejects.toThrow("The file has 3 rows. The limit is 2.");
    await expect(csv('a,b\n1,2\n"open,3\n4,5')).rejects.toThrow("quote near row");
    await expect(csv("a\n1\n2", 2)).resolves.toBeTruthy();
  });
});

describe("parseCSV with a file above 1 MB", () => {
  /** The file is read in slices of this many characters, and then up to the end of a row. */
  const SLICE = 1024 * 1024;
  const ROW = '"1234","abcde"\r\n';

  /** Rows that are `chars` characters long together. */
  function rowsOf(chars: number) {
    const count = Math.floor(chars / ROW.length) - 1;
    const padding = "x".repeat(chars - count * ROW.length - '"","b"\r\n'.length);
    return `"${padding}","b"\r\n${ROW.repeat(count)}`;
  }

  /**
   * A file in which slice number `slice` has its last character right between
   * `before` and `after`, when the slices before it end with a row. `line` is
   * the line of the file where `before` starts.
   */
  function cutBetween(slice: number, before: string, after: string, rowsAfter = 1000) {
    const header = '"a","b"\r\n';
    const slices = Array.from({ length: slice }, (_, i) =>
      rowsOf(SLICE - (i === 0 ? header.length : 0) - (i === slice - 1 ? before.length : 0))
    );
    const start = header + slices.join("");
    expect(start.length + before.length).toBe(slice * SLICE);
    return { text: start + before + after + ROW.repeat(rowsAfter), line: start.split("\n").length };
  }

  describe.each([[1], [2]])("at the end of slice %i", (slice) => {
    it.each([
      ["inside the line end", '"1","2"\r', "\n"],
      ["before the line end", '"1","2"', "\r\n"],
      ["after the line end", '"1","2"\r\n', ""],
      ["between a closing quote and a space", '"1"', ' ,"2"\r\n'],
      ["between a space after a closing quote and the comma", '"1" ', ',"2"\r\n'],
      ["inside an escaped quote", '"1","2"', '""\r\n'],
    ])("reads every row when it is %s", async (_, before, after) => {
      const { text, line } = cutBetween(slice, before, after);
      const { rows } = await csv(text);
      expect(rows).toHaveLength(line - 1 + 1000);
      expect(rows[line - 3]).toEqual({ a: "1234", b: "abcde" });
      expect(rows[line - 2]).toEqual({ a: "1", b: after.startsWith('"') ? '2"' : "2" });
      expect(rows[line - 1]).toEqual({ a: "1234", b: "abcde" });
    });

    it.each([
      ["a stray quote in the row that two slices share", '"1"x', ',"2"\r\n', 1000, 0],
      ["a stray quote in the row after a cut line end", '"1","2"\r', '\n"1"x,"2"\r\n', 1000, 1],
      ["an unclosed quote in the row after a cut line end", '"1","2"\r', '\n"1","2\r\n', 1000, 1],
      ["an unclosed quote in the last row", '"1","2"\r', '\n"1","2', 0, 1],
    ])("refuses %s, with the right row", async (_, before, after, rowsAfter, offset) => {
      const { text, line } = cutBetween(slice, before, after, rowsAfter);
      await expect(csv(text)).rejects.toThrow(
        `The file could not be read: there is a stray or unclosed quote near row ${line + offset}.`
      );
    });
  });

  it("hands control back to the page between the slices", async () => {
    let turn = 0;
    let timer = setTimeout(function next() {
      turn++;
      timer = setTimeout(next, 0);
    }, 0);
    const parse = vi.spyOn(Papa, "parse");
    const turns: number[] = [];
    try {
      const text = `a,b\r\n${ROW.repeat((3 * SLICE) / ROW.length)}`;
      parse.mockImplementation(((...args: Parameters<typeof Papa.parse>) => {
        if (String(args[0]).length > SLICE / 2) turns.push(turn);
        return original(...args);
      }) as typeof Papa.parse);
      expect((await csv(text)).rows).toHaveLength((3 * SLICE) / ROW.length);
    } finally {
      clearTimeout(timer);
      parse.mockRestore();
    }
    expect(new Set(turns).size).toBeGreaterThanOrEqual(3);
  });

  // Papa Parse guesses the line end from the first 1 MB, and leaves out all text between two quotes.
  // When the guess is CR, a CR inside a cell ends a row.
  it.each([
    ["an inch mark in the header", 'Name,Width 5"', (x: string) => `"1${x}","2"`, 50_000, ["1", "2"], "x\ry,2"],
    ["a comma in every cell of a semicolon file", 'Smith, J, 5";b', (x: string) => `"x, y, ${x}";"2"`, 50_000, ["x, y,", "2"], "x\ry;2"],
    ["one row that fills the first 1 MB", "a,b", (x: string) => `"1${x}","2"`, 0, ["1", "2"], "x\ry,2"],
  ])("finds the line end when 1 MB ends inside one, with %s", async (_, header, row, count, values, withCr) => {
    const line = `${row("")}\r\n`;
    const start = `${header}\r\n${line.repeat(count)}`;
    const padding = "x".repeat(SLICE + 1 - start.length - line.length);
    const text = `${start}${row(padding)}\r\n${line.repeat(100)}${withCr}\r\n`;
    expect(text.slice(SLICE - 1, SLICE + 1)).toBe("\r\n");

    const { rows } = await csv(text);
    expect(rows).toHaveLength(count + 1 + 100 + 1);
    expect(Object.values(rows[0])).toEqual(count ? values : [`1${padding}`, "2"]);
    expect(Object.values(rows[rows.length - 2])).toEqual(values);
    expect(Object.values(rows[rows.length - 1])).toEqual(["x\ry", "2"]);
  });
});

describe("parseExcel", () => {
  it.each(["xlsx", "xls"] as const)("reads .%s", async (type) => {
    const r = await parseExcel(xlsx([["Name", "Age"], ["Ann", 30], ["José", 41.5]], undefined, type));
    expect(r).toMatchObject({ headers: ["Name", "Age"], fileType: "excel" });
    expect(r.rows).toEqual([{ Name: "Ann", Age: 30 }, { Name: "José", Age: 41.5 }]);
  });

  it("turns date cells into dates, whatever field they are mapped to", async () => {
    const r = await parseExcel(
      xlsx([["Start", "At"], [45306, 45306.5]], (ws) => {
        ws.A2.z = "dd/mm/yyyy";
        ws.B2.z = "yyyy-mm-dd hh:mm";
      })
    );
    expect(r.rows).toEqual([{ Start: "2024-01-15", At: "2024-01-15 12:00:00" }]);
  });

  it("respects the 1904 date system of older Mac files", async () => {
    const r = await parseExcel(
      xlsx([["Start"], [43844]], (ws, wb) => {
        ws.A2.z = "yyyy-mm-dd";
        wb.Workbook = { WBProps: { date1904: true } };
      })
    );
    expect(r.rows).toEqual([{ Start: "2024-01-15" }]);
  });

  it("keeps leading zeros that come from the cell format", async () => {
    const r = await parseExcel(xlsx([["ID"], [42]], (ws) => { ws.A2.z = "00000"; }));
    expect(r.rows).toEqual([{ ID: "00042" }]);
  });

  it("drops blank rows and handles gaps in the header", async () => {
    const r = await parseExcel(xlsx([[], ["A", null, "C"], ["1", null, "3"], [], ["4", "x", "6"], [null, null]]));
    expect(r.headers).toEqual(["A", "Column 2", "C"]);
    expect(r.rows).toEqual([{ A: "1", "Column 2": "", C: "3" }, { A: "4", "Column 2": "x", C: "6" }]);
  });

  it("uses the first visible sheet that has content", async () => {
    const f = xlsx([["hidden"], ["1"]], (_, wb) => {
      XLSX.utils.book_append_sheet(wb, {}, "Empty");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Name"], ["Ann"]]), "People");
      wb.Workbook = { Sheets: [{ Hidden: 1 }, { Hidden: 0 }, { Hidden: 0 }] };
    });
    expect((await parseExcel(f)).headers).toEqual(["Name"]);
  });

  it("explains empty and damaged files", async () => {
    await expect(parseExcel(xlsx([]))).rejects.toThrow("The file is empty.");
    const zip = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4, 5, 6, 7, 8]);
    await expect(parseExcel(file(zip, "x.xlsx"))).rejects.toThrow("could not be read");
  });
});

describe("detectMetadataRow", () => {
  const rows = [{ a: "1", b: "2" }, { a: "3", b: "4" }];
  it("finds an instruction row", () => {
    expect(detectMetadataRow([...rows, { a: "Accepted values: Yes or No", b: "required" }], ["a", "b"])).toMatchObject({ rowIndex: 2 });
  });
  it("leaves long but ordinary data alone", () => {
    const last = { a: "christopher.longname@company.com", b: "1234 Massachusetts Avenue, Springfield" };
    expect(detectMetadataRow([...rows, last], ["a", "b"])).toBeNull();
  });
  it("only removes the row when asked to", () => {
    const grid = [["a", "b"], ["1", "2"], ["3", "4"], ["Accepted values: Yes or No", "required"]];
    expect(gridToImportedData(grid, { name: "f", type: "csv" }).rows).toHaveLength(3);
    const r = gridToImportedData(grid, { name: "f", type: "csv" }, undefined, { autoDetectMetadataRow: true });
    expect(r.rows).toHaveLength(2);
    expect(r.metadataRow?.hints.a).toContain("Accepted");
  });
});
