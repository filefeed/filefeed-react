import resolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";
import terser from "@rollup/plugin-terser";
import dts from "rollup-plugin-dts";
import { readFileSync } from "node:fs";
import { stylesPlugin } from "./scripts/styles-plugin.mjs";

const pkg = JSON.parse(readFileSync("./package.json", "utf8"));
const externalNames = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies)];
const external = (id) => externalNames.some((name) => id === name || id.startsWith(`${name}/`));

// Next.js needs the directive at the very top of the entry. Rollup drops it
// from sources and terser moves it, so it is added to the finished file.
const useClient = {
  name: "use-client",
  renderChunk: { order: "post", handler: (code, chunk) => (chunk.isEntry ? `"use client";\n${code}` : null) },
};

const output = (format, ext) => ({
  dir: "dist",
  format,
  exports: "named",
  interop: "auto",
  entryFileNames: `index.${ext}`,
  chunkFileNames: `chunks/[name]-[hash].${ext}`,
});

export default [
  {
    input: { index: "src/client.ts" },
    external,
    output: [output("es", "mjs"), output("cjs", "cjs")],
    onwarn(warning, warn) {
      if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
    },
    plugins: [
      stylesPlugin(),
      resolve({ browser: true, extensions: [".mjs", ".js", ".ts", ".tsx"] }),
      typescript({ tsconfig: "./tsconfig.json", noEmit: false, declaration: false, outputToFilesystem: false, exclude: ["**/*.test.*"] }),
      terser({ format: { comments: false } }),
      useClient,
    ],
  },
  {
    input: "src/client.ts",
    external: (id) => external(id) || id.startsWith("virtual:"),
    output: [
      { file: "dist/index.d.ts", format: "es" },
      { file: "dist/index.d.mts", format: "es" },
    ],
    plugins: [dts()],
  },
];
