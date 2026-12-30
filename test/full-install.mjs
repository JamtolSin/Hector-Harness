// An install from before config.json had every catalog item on. A test that checks a full install
// starts from that state by writing this config into its throwaway home first.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const allOn = (home) => {
  const catalog = JSON.parse(fs.readFileSync(path.join(REPO, "catalog.json"), "utf8"));
  const on = {};
  for (const name of [...Object.keys(catalog.skills), ...Object.keys(catalog.features)]) on[name] = true;
  fs.mkdirSync(path.join(home, ".hector"), { recursive: true });
  fs.writeFileSync(path.join(home, ".hector", "config.json"), JSON.stringify({ version: 1, on }, null, 2) + "\n");
};
