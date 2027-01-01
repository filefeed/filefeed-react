import { describe, expect, it } from "vitest";
import { defaultTexts } from "../texts";
import type { FilefeedTexts } from "../texts";
import { IMPORTER_STOPS, VALUE_MAPPING_STOPS } from "../test/textTour";

const KEYS = Object.keys(defaultTexts) as (keyof FilefeedTexts)[];
/** Names and the header of the downloaded files: they are not on the screen. */
const IN_FILES = ["templateFileName", "errorsFileName", "errorsFileHeader"];

/** Every text is its number in the list and the values of its places, so it has no Latin letter of its own. */
const MARKERS = Object.fromEntries(
  KEYS.map((key, i) => [key, (places: Record<string, unknown>) => `⟦${i}⟧${Object.values(places).join("|")}`])
) as Partial<FilefeedTexts>;

const ATTRIBUTES = [
  "aria-label", "aria-description", "aria-roledescription", "aria-valuetext", "aria-placeholder", "placeholder", "title", "alt",
];

/** Every text in the page, as someone would read or hear it. */
function textsOnPage(): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    if (walker.currentNode.parentElement?.tagName !== "STYLE") found.push(walker.currentNode.textContent ?? "");
  }
  for (const el of document.body.querySelectorAll("*")) {
    for (const name of ATTRIBUTES) found.push(el.getAttribute(name) ?? "");
  }
  return found;
}

describe.each([
  ["the importer", IMPORTER_STOPS, KEYS.filter((k) => !k.startsWith("values") && !IN_FILES.includes(k))],
  ["ValueMappingStep", VALUE_MAPPING_STOPS, KEYS.filter((k) => k.startsWith("values"))],
])("every text of %s comes from the catalogue", (_, stops, keys) => {
  const seen = new Set<string>();

  // The data of the tour is Greek. A Latin letter is a text that is written in the code.
  it.each(Object.entries(stops))("%s", async (_name, stop) => {
    let looks = 0;
    await stop({
      props: { texts: MARKERS },
      look: () => {
        looks++;
        const page = textsOnPage();
        for (const text of page) for (const [, i] of text.matchAll(/⟦(\d+)⟧/g)) seen.add(KEYS[Number(i)]);
        expect(page.filter((t) => /\p{Script=Latin}/u.test(t))).toEqual([]);
      },
    });
    expect(looks).toBeGreaterThan(0);
  });

  it("shows each text of the catalogue somewhere on the way", () => {
    expect(keys.filter((k) => !seen.has(k))).toEqual([]);
  });
});
