import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import postcss from "postcss";

const require = createRequire(import.meta.url);
const ID = "virtual:filefeed-styles";
const ROOT = ".filefeed-root";

/** Styles of the Mantine components the importer renders, in Mantine's own order. */
const MANTINE_PARTS = [
  "global", "ScrollArea", "UnstyledButton", "VisuallyHidden", "Paper", "Popover", "CloseButton",
  "Group", "Loader", "Overlay", "ModalBase", "Input", "InlineInput", "Flex", "Checkbox",
  "ActionIcon", "Badge", "Button", "Card", "Combobox", "Divider", "LoadingOverlay", "Modal",
  "Stack", "Table", "Text", "ThemeIcon", "Title", "Tooltip",
];

/**
 * Confines a selector to the importer. Mantine ships page-wide rules (a reset,
 * :root variables, classes shared by every Mantine version); without this they
 * would restyle the application the importer is embedded in.
 */
export function scopeSelector(selector) {
  const s = selector.trim();
  if (s.startsWith(ROOT)) return s;
  if (s === ":root") return ROOT;
  const scheme = /^(:where\()?(\[data-mantine-color-scheme[^\]]*\])(\))?\s*(.*)$/s.exec(s);
  if (scheme) return `${ROOT}${scheme[1] ?? ""}${scheme[2]}${scheme[3] ?? ""} ${scheme[4]}`.trim();
  const dir = /^(:where\()?(\[dir=[^\]]*\])(\))?\s+(.*)$/s.exec(s);
  if (dir) return `${dir[2]} ${ROOT} ${dir[4]}`;
  return `${ROOT} ${s}`;
}

export function scopeCss(css) {
  const root = postcss.parse(css);
  root.walkRules((rule) => {
    const parent = rule.parent;
    if (parent?.type === "atrule" && /keyframes$/i.test(parent.name)) return;
    if (parent?.type === "rule") return; // Nested rules inherit the scope of their parent.
    if (rule.selectors.every((s) => s.trim() === "body")) {
      rule.remove();
      return;
    }
    rule.selectors = rule.selectors.map(scopeSelector);
  });
  root.walkComments((c) => c.remove());
  root.walkAtRules((r) => {
    if (r.nodes && r.nodes.length === 0) r.remove();
  });
  return root.toString().replace(/\s*\n\s*/g, " ").replace(/\s*([{};,])\s*/g, "$1").trim();
}

export async function buildStyles() {
  const core = path.dirname(require.resolve("@mantine/core/styles.css"));
  const parts = await Promise.all(
    MANTINE_PARTS.map((name) => readFile(path.join(core, "styles", `${name}.css`), "utf8"))
  );
  const own = await readFile(fileURLToPath(new URL("../src/styles/filefeed.css", import.meta.url)), "utf8");
  return scopeCss([...parts, own].join("\n"));
}

/** Works in both Rollup and Vite, so tests run against the CSS that ships. */
export function stylesPlugin() {
  return {
    name: "filefeed-styles",
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load: async (id) => (id === `\0${ID}` ? `export default ${JSON.stringify(await buildStyles())};` : null),
  };
}
