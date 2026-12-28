// `npm run worker`: puts the Worker in the user's Cloudflare account and tells Mochi to use it.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const parent = process.platform === "win32" ? process.env.LOCALAPPDATA : join(homedir(), "Library/Application Support");
const file = join(parent, "Mochi", "data", "picture-proxy.json");
// Setting up again keeps the key.
const key = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).key : randomBytes(32).toString("hex");

const folder = mkdtempSync(join(tmpdir(), "mochi-worker-"));
const secrets = join(folder, "secrets.json");
const output = join(folder, "output.json");
let address;
try {
  writeFileSync(secrets, JSON.stringify({ KEY: key }), { mode: 0o600 });
  const wrangler = ["exec", "--yes", "--", "wrangler@4.177.0", "deploy", "--secrets-file", secrets];
  const { status } = spawnSync(process.execPath, [process.env.npm_execpath, ...wrangler], {
    cwd: import.meta.dirname,
    stdio: "inherit",
    env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: output },
  });
  if (status !== 0) stop("Cloudflare did not take the Worker. Mochi is unchanged.");
  const lines = readFileSync(output, "utf8").trim().split("\n");
  const deployed = lines.map((line) => JSON.parse(line)).find(({ type }) => type === "deploy");
  address = deployed?.targets?.find((target) => target.startsWith("https://"));
} finally {
  rmSync(folder, { recursive: true });
}
if (!address) stop("Cloudflare did not say where the Worker is. Mochi is unchanged.");

console.log(`\nTrying ${address} …`);
const headers = { Authorization: `Bearer ${key}`, "X-Picture": "https://www.google.com/favicon.ico" };
// A new address takes a while to work everywhere.
let answer;
for (let i = 0; i < 24 && !answer?.ok; i++) {
  if (i > 0) await wait(5000);
  answer = await fetch(address, { headers }).catch(() => undefined);
}
if (!answer?.ok) stop(`It did not fetch a picture (${answer?.status ?? "no answer"}). Mochi is unchanged.`);

mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify({ address, key }, null, 2), { mode: 0o600 });
console.log(`It works. Mochi now loads pictures through it.
Senders can see the name ${new URL(address).hostname.split(".").slice(1).join(".")}. If it says who you are, change
it in the Cloudflare dashboard under Workers & Pages, then run this again.
To stop using it, delete ${file}`);

function stop(problem) {
  console.error(`\n${problem}`);
  process.exitCode = 1;
  process.exit();
}
