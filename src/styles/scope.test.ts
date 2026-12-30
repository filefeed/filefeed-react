import { describe, it, expect } from "vitest";
import postcss from "postcss";
import css from "virtual:filefeed-styles";
import { scopeCss, scopeSelector } from "../../scripts/styles-plugin.mjs";

describe("shipped styles", () => {
  it("cannot reach anything outside .filefeed-root", () => {
    const outside: string[] = [];
    postcss.parse(css).walkRules((rule) => {
      const parent = rule.parent as { type?: string; name?: string } | undefined;
      if (parent?.type === "rule" || (parent?.type === "atrule" && /keyframes$/.test(parent.name ?? ""))) return;
      for (const s of rule.selectors) if (!/^(\[dir=[^\]]*\] )?\.filefeed-root/.test(s)) outside.push(s);
    });
    expect(css.length).toBeGreaterThan(10_000);
    expect(outside).toEqual([]);
  });

  it.each([
    [":root", ".filefeed-root"],
    [".m_1", ".filefeed-root .m_1"],
    [".filefeed-root .x", ".filefeed-root .x"],
    [":where([data-mantine-color-scheme='dark']) .m_1", ".filefeed-root:where([data-mantine-color-scheme='dark']) .m_1"],
    [":where([dir=\"rtl\"]) .m_1", "[dir=\"rtl\"] .filefeed-root .m_1"],
  ])("scopes %s", (a, b) => expect(scopeSelector(a)).toBe(b));

  it("drops the page-wide body rule and leaves keyframes alone", () => {
    expect(scopeCss("body{margin:0} @keyframes a{from{top:0}to{top:1px}}")).toBe("@keyframes a{from{top:0}to{top:1px}}");
  });
});
