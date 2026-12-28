/**
 * Builds the installer, signs it for its version, and writes what installed copies of Mochi look for.
 * With `--draft` it also puts both in a draft release that only the developer sees. Once that is
 * published on GitHub, every Mochi offers the update.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const REPO = "Mifuyuu/Mochi";
// Never in the repository. Without it, copies that are installed can never be updated again.
const KEY = join(homedir(), ".tauri", "mochi.key");
// Neither is this. `build.rs` puts it in the program, so that people can sign in.
const CLIENT = process.env.MOCHI_CLIENT ?? join(process.env.LOCALAPPDATA, "Mochi", "data", "oauth-client.json");

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const file = `Mochi_${version}_x64-setup.exe`;
const run = (program, ...args) => execFileSync(program, args, { stdio: ["ignore", "inherit", "inherit"] });
const tauri = (...args) => run(process.execPath, "node_modules/@tauri-apps/cli/tauri.js", ...args);

run(process.execPath, "licenses.mjs");
// Rust writes where the source was into the program, and with it the name of the developer's account.
process.env.CARGO_ENCODED_RUSTFLAGS = [`--remap-path-prefix=${homedir()}=~`, `--remap-path-prefix=${process.cwd()}=mochi`].join("\x1f");
process.env.MOCHI_CLIENT = CLIENT;
tauri("build", "--bundles", "nsis");
const program = readFileSync("src-tauri/target/release/mochi.exe").toString("latin1").replaceAll("\0", "");
const { client_id, client_secret } = JSON.parse(readFileSync(CLIENT, "utf8")).installed;
const found = Object.entries({ "name of your account": basename(homedir()), client_id, client_secret }).find(([, text]) =>
  program.toLowerCase().includes(text.toLowerCase()),
);
if (found) throw new Error(`The ${found[0]} can be read in the program`);
mkdirSync("release", { recursive: true });
const installer = join("release", file);
copyFileSync(join("src-tauri/target/release/bundle/nsis", file), installer);
tauri("signer", "sign", "--private-key-path", KEY, "--password", "", "--app-version", version, installer);
const latest = join("release", "latest.json");
const update = {
  version,
  platforms: {
    "windows-x86_64": {
      signature: readFileSync(`${installer}.sig`, "utf8"),
      url: `https://github.com/${REPO}/releases/download/v${version}/${file}`,
    },
  },
};
writeFileSync(latest, JSON.stringify(update, null, 2));
if (process.argv.includes("--draft")) {
  // The tag marks the source that this was built from, as the license asks for.
  const source = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  run("gh", "release", "create", `v${version}`, "--repo", REPO, "--target", source, "--draft", "--title", `Mochi ${version}`, "--notes", "", installer, latest);
}
