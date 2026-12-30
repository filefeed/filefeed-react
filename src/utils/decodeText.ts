const DETECTION_SAMPLE = 512 * 1024;

function decode(bytes: Uint8Array, encoding: string, fatal = false): string | null {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Letter patterns that only make sense in Windows-1250: "Petrović" read as
 * Windows-1252 would be "Petroviæ", "Wałęsa" would be "Wa³êsa".
 */
const CENTRAL_EUROPEAN = /[šŠžŽťŤźŹ]|ić(?!\p{L})|[ae]č|\p{L}[łąż](?=\p{L})|ő(?!e)/gu;

/** The reverse: "Muñoz" and "Hélène" read as Windows-1250 would be "Muńoz" and "Hélčne". */
const WESTERN = /ń(?=[aeiou])|ŕ|č[b-df-hj-np-tv-z]{1,2}es?(?!\p{L})/giu;

/**
 * Windows-1250 and Windows-1252 use the same bytes for different letters, and
 * statistical detection nearly always answers 1252. A few foreign names in a
 * Western file must not tip the scale, hence the share.
 */
function westernOrCentral(bytes: Uint8Array): string {
  const text = decode(bytes, "windows-1250") ?? "";
  const accented = text.match(/[^\p{ASCII}\p{P}\p{S}\s]/gu)?.length ?? 0;
  const central = text.match(CENTRAL_EUROPEAN)?.length ?? 0;
  const western = text.match(WESTERN)?.length ?? 0;
  return central > western && central * 20 >= accented ? "windows-1250" : "windows-1252";
}

/**
 * Short Western files are sometimes taken for Greek or Cyrillic ("Mόller").
 * In real text of another script, words do not mix it with Latin letters.
 */
function mixesScripts(text: string): boolean {
  const foreign = text.match(/(?:(?!\p{Script=Latin})\p{L})+/gu)?.length ?? 0;
  const mixed = text.match(/[a-z](?!\p{Script=Latin})\p{L}|(?!\p{Script=Latin})\p{L}[a-z]/giu)?.length ?? 0;
  return foreign > 0 && mixed * 2 >= foreign;
}

/**
 * Decodes a text file. A byte order mark is trusted, then UTF-8 is tried on
 * the whole file, since text in another encoding is almost never valid UTF-8.
 * Only files that fail that are handed to statistical detection.
 */
export async function decodeText(bytes: Uint8Array): Promise<string> {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode(bytes, "utf-16le") ?? "";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode(bytes, "utf-16be") ?? "";

  const utf8 = decode(bytes, "utf-8", true);
  if (utf8 !== null) {
    if (!utf8.slice(0, 1000).includes("\u0000")) return utf8;
    // UTF-16 without a mark: every other byte of plain text is zero.
    return decode(bytes, bytes[0] === 0 ? "utf-16be" : "utf-16le") ?? utf8;
  }

  const sample = bytes.subarray(0, DETECTION_SAMPLE);
  let detected: string | null = null;
  try {
    const mod = await import("jschardet");
    const detect = mod.detect ?? (mod as unknown as { default: typeof mod }).default.detect;
    // One character per byte, which is the input jschardet expects.
    let binary = "";
    for (let i = 0; i < sample.length; i += 8192) {
      binary += String.fromCharCode(...sample.subarray(i, i + 8192));
    }
    const result = detect(binary);
    if (result?.encoding && (result.confidence ?? 0) >= 0.5) detected = result.encoding.toLowerCase();
  } catch {
    // Fall through to the most common legacy encoding.
  }
  // ISO-8859-2 has no printable characters in 0x80-0x9F; Windows-1250 has.
  if (detected === "iso-8859-2" && sample.some((b) => b >= 0x80 && b <= 0x9f)) detected = "windows-1250";
  if (
    !detected ||
    ["ascii", "utf-8", "windows-1252", "iso-8859-1"].includes(detected) ||
    mixesScripts(decode(sample, detected) ?? "")
  ) {
    detected = westernOrCentral(sample);
  }
  return decode(bytes, detected) ?? decode(bytes, "windows-1252") ?? "";
}
