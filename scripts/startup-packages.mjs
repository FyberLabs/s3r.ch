/**
 * Packages require()'d from the seed peer only, outside the
 * Next.js server bundle. Prints one package name per line.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function packageName(spec) {
  if (spec.startsWith("@")) {
    const [scope, name] = spec.split("/");
    if (!scope || !name) throw new Error(`bad package spec ${spec}`);
    return `${scope}/${name}`;
  }
  return spec.split("/")[0];
}

function walk(file, seen, packages) {
  const abs = path.resolve(file);
  if (seen.has(abs) || !fs.existsSync(abs)) return;
  seen.add(abs);
  const text = fs.readFileSync(abs, "utf8");
  for (const match of text.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = match[1];
    if (spec.startsWith("node:")) continue;
    if (spec.startsWith(".")) {
      let next = path.resolve(path.dirname(abs), spec);
      if (!fs.existsSync(next) && fs.existsSync(`${next}.cjs`)) next = `${next}.cjs`;
      walk(next, seen, packages);
      continue;
    }
    packages.add(packageName(spec));
  }
}

export function startupPackages() {
  const packages = new Set();
  const seen = new Set();
  walk(path.join(ROOT, "lib/gun-server.ts"), seen, packages);
  return [...packages].sort((a, b) => a.localeCompare(b));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packages = startupPackages();
  if (!packages.includes("gun")) {
    console.error("startup package list does not include gun");
    process.exit(1);
  }
  for (const name of packages) console.log(name);
}
