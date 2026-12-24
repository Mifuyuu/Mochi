/** Writes the licenses of everything that is part of Mochi on Windows to `src-tauri/licenses.txt`. */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "vite";

const TARGET = "x86_64-pc-windows-msvc";
const cargo = (...args) => execFileSync("cargo", args, { cwd: "src-tauri", encoding: "utf8", maxBuffer: 1 << 28 });

/** Some come without a text. These are by the same authors as another that has it, or share its license. */
const SAME = { "alloc-stdlib": "alloc-no-stdlib", selectors: "cssparser" };
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Every package with its license, where it comes from, and the texts it comes with. */
const parts = [];
const add = (name, version, license, source, folder) => {
  const files = readdirSync(folder).filter((file) => /^(licen[cs]e|copying|copyright|notice|unlicense)/i.test(file) && !/\.(rs|js|html|spdx)$/i.test(file));
  const texts = files.flatMap((file) => {
    try {
      return [readFileSync(join(folder, file), "utf8")];
    } catch {
      return readdirSync(join(folder, file)).map((one) => readFileSync(join(folder, file, one), "utf8"));
    }
  });
  parts.push({ name, version, license, source, texts });
};

const { packages } = JSON.parse(cargo("metadata", "--format-version", "1", "--filter-platform", TARGET));
const tree = cargo("tree", "--target", TARGET, "-e", "no-build,no-dev", "--prefix", "none", "--format", "{p}");
const used = new Set(tree.split("\n").map((line) => line.split(" ").slice(0, 2).join(" ")));
for (const { name, version, license, authors, repository, source, manifest_path } of packages) {
  if (!source || !used.has(`${name} v${version}`)) continue;
  add(name, version, license, `https://crates.io/crates/${name}/${version}`, dirname(manifest_path));
  parts.at(-1).authors = authors.map((author) => author.replace(/ <.*>/, "")).join(", ") || repository;
}

const modules = new Set();
const collect = {
  name: "collect",
  generateBundle: (_, bundle) => {
    for (const one of Object.values(bundle)) for (const id of one.moduleIds ?? []) modules.add(id.replaceAll("\\", "/"));
  },
};
await build({ logLevel: "error", build: { write: false }, plugins: [collect] });
// Styles and fonts are not among the modules.
const roots = new Set(["tailwindcss", "tw-animate-css", "shadcn", "@fontsource-variable/geist"].map((name) => `node_modules/${name}`));
for (const id of modules) {
  const root = /^.*?(node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)\//.exec(id)?.[1];
  if (root && existsSync(join(root, "package.json"))) roots.add(root);
}
for (const root of roots) {
  const { name, version, license, author } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  add(name, version, license, `https://www.npmjs.com/package/${name}/v/${version}`, root);
  parts.at(-1).authors = (author?.name ?? author ?? `the authors of ${name}`).replace(/ <.*>.*/, "");
}

parts.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
for (const part of parts.filter(({ texts }) => !texts.length)) {
  const same = parts.find(({ name }) => name === SAME[part.name]);
  if (same) part.texts = same.texts;
  else if (/\bMIT\b/.test(part.license)) part.texts = [`MIT License\n\nCopyright (c) ${part.authors}\n\n${MIT}`];
  if (!part.texts.length) throw new Error(`The license of ${part.name} (${part.license}) has no text`);
}

/** The same text is written once, under all the packages that have it. */
const groups = new Map();
for (const part of parts) {
  for (const text of part.texts) {
    const key = text.replace(/\s+/g, " ").trim();
    if (!groups.has(key)) groups.set(key, { text: text.replace(/\r/g, "").trim(), names: new Set() });
    groups.get(key).names.add(`${part.name} ${part.version}`);
  }
}
const line = "-".repeat(80);
const list = parts.map(({ name, version, license, source }) => `${name} ${version}: ${license ?? "see below"}\n  ${source}`);
const all = [...groups.values()].map(({ text, names }) => `${line}\n${[...names].join(", ")}\n${line}\n\n${text}`);
writeFileSync(
  "src-tauri/licenses.txt",
  `Mochi contains the software below, by others. Each stays under its own license.
Where there is a choice of licenses, any of them may be used. The source code of each is at its
address, also of those under the Mozilla Public License 2.0 (MPL-2.0), which Mochi did not change.
SQLite, which rusqlite brings along, is in the public domain. The installer is made with NSIS.

${list.join("\n")}

${all.join("\n\n")}
`,
);
console.log(`${parts.length} packages, ${groups.size} texts`);
