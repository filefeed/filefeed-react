import { describe, expect, it } from "vitest";
import { endsRowsWithCr, readRows } from "./csvRows";

const COMMA = { delimiter: ",", crEndsRow: false };
const lf = (file: string, format = COMMA) => readRows(file, format, 0).text;

describe("readRows", () => {
  it.each([
    ["a Windows line end after the header only", "a,b\r\n1,2\n3,4\n", "a,b\n1,2\n3,4\n"],
    ["a Windows line end in one row", "a,b\n1,2\r\n3,4", "a,b\n1,2\n3,4"],
    ["no line end but LF", 'a,b\n1,"x\ny"\n', 'a,b\n1,"x\ny"\n'],
    ["an inch mark", 'Size 5"\r\n6"\r\n7"\r\n', 'Size 5"\n6"\n7"\n'],
    ["a space before the quote", 'a, "b\r\nc"\r\n', 'a, "b\nc"\n'],
  ])("makes every line end LF with %s", (_, file, text) => {
    expect(readRows(file, COMMA, 0)).toEqual({ text, end: file.length });
  });

  it.each([
    ["at the start of the file", '"x\r\ny",1\r\n', '"x\r\ny",1\n'],
    ["after a delimiter", '1,"x\r\ny"\r\n', '1,"x\r\ny"\n'],
    ["after a line end", 'a\r\n"x\r\ny"\r\n', 'a\n"x\r\ny"\n'],
    ["with quotes in it", '"""x""\r\ny"""\r\n', '"""x""\r\ny"""\n'],
    ["with nothing but a line break", '"\r\n"\r\n"\r\n"\r\n', '"\r\n"\n"\r\n"\n'],
    ["with spaces after it", '"x\r\ny" \t,"z\r\n"  \r\n1\r\n', '"x\r\ny" \t,"z\r\n"  \n1\n'],
    ["with a stray quote in it", '"x"y\r\nz"\r\n', '"x"y\r\nz"\n'],
    ["that is never closed", 'a\r\n"x\r\ny\r\n', 'a\n"x\r\ny\r\n'],
  ])("keeps the line break in a quoted cell %s", (_, file, text) => {
    expect(lf(file)).toBe(text);
  });

  it.each([[","], [";"], ["\t"], ["|"]])("takes a quote after %j for the start of a cell, and after no other", (delimiter) => {
    const format = { delimiter, crEndsRow: false };
    expect(lf(`1${delimiter}"x\r\ny"${delimiter}2\r\n`, format)).toBe(`1${delimiter}"x\r\ny"${delimiter}2\n`);
    expect(lf('1:"x\r\ny"\r\n', format)).toBe('1:"x\ny"\n');
  });

  it("ends a row at a CR only when CR is a line end of the file", () => {
    const file = 'a,b\r1,x\ry\r\n"2"\r"3\r4"\r';
    expect(lf(file)).toBe('a,b\r1,x\ry\n"2"\r"3\r4"\r');
    expect(lf(file, { delimiter: ",", crEndsRow: true })).toBe('a,b\n1,x\ny\n"2"\n"3\r4"\n');
  });

  it("stops after a number of rows, and says where the next one starts", () => {
    const file = 'a\r\n"1\r\n2"\r\n\n3\n4';
    const first = readRows(file, COMMA, 0, { rows: 3 });
    expect(first.text).toBe('a\n"1\r\n2"\n\n');
    expect(readRows(file, COMMA, first.end, { rows: 2 })).toEqual({ text: "3\n4", end: file.length });
  });

  it.each([[false], [true]])("gives the same rows when it stops after any number of characters (CR ends a row: %s)", (crEndsRow) => {
    const file = 'a,b\r\n"1\r\n,""2""" ,x\n\r\n5",\r6\r\r\n"7"\r,"8\n"\r\n"","\r\n"\n9,10';
    const format = { delimiter: ",", crEndsRow };
    const whole = lf(file, format);
    for (let chars = 1; chars <= file.length; chars++) {
      const parts: string[] = [];
      for (let start = 0; start < file.length; ) {
        const { text, end } = readRows(file, format, start, { chars });
        expect(end - start >= chars || end === file.length).toBe(true);
        if (end < file.length) expect(text.endsWith("\n")).toBe(true);
        parts.push(text);
        start = end;
      }
      expect(parts.join("")).toBe(whole);
    }
  });
});

describe("endsRowsWithCr", () => {
  it.each([
    ["a\r1\r2\r", true],
    ["a\r\n1\r\n2\r\n", false],
    ["a\n1\n2\n", false],
    ["a\r\n1\n2\n", false],
    ["a\nx\ry\n", false],
    ["a", false],
  ])("says for %j: %s", (file, answer) => {
    expect(endsRowsWithCr(file)).toBe(answer);
  });
});
