// Read and write single values in .env without printing them. Used by the setup scripts,
// so private keys go straight from where they are made into .env and are never copied or pasted.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = ".env";

export function envFileExists(): boolean {
  return existsSync(FILE);
}

export function envFileGet(key: string): string {
  if (!existsSync(FILE)) return "";
  return readFileSync(FILE, "utf8").match(new RegExp(`^${key}=([^\\s#]*)`, "m"))?.[1] ?? "";
}

export function envFileSet(values: Record<string, string>): void {
  let env = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
  for (const [k, v] of Object.entries(values)) {
    const re = new RegExp(`^${k}=.*$`, "m");
    env = re.test(env) ? env.replace(re, `${k}=${v}`) : env.trimEnd() + `\n${k}=${v}\n`;
  }
  writeFileSync(FILE, env);
}
