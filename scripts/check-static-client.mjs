import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const forbidden = /^(?:next|@azure|pg|express|fastify|undici|node:worker_threads)(?:\/|$)/;
const sensitive = /(?:^|_)(?:SECRET|CREDENTIAL|PASSWORD|TOKEN|KEY|AUTH$)/;

export function findings(path, source) {
  const hits = [];
  function dependency(name) {
    if (forbidden.test(name)) hits.push("module " + name);
  }
  if (/(^|\/)(?:app|pages)\/api\/.*/.test(path) || /(^|\/)route\.[cm]?[jt]sx?$/.test(path)) hits.push("route");
  if (/(^|\/)package\.json$/.test(path)) {
    const pkg = JSON.parse(source);
    for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      Object.keys(pkg[key] ?? {}).forEach(dependency);
    }
  }
  if (!/\.[cm]?[jt]sx?$/.test(path)) return hits;
  for (const match of source.matchAll(/\b(?:from|import|require)\s*(?:\(\s*)?["'`]([^"'`]+)["'`]/g)) {
    dependency(match[1]);
  }
  if (!/^(?:scripts|tools)\//.test(path) && !/\.(?:test|spec)\./.test(path)) {
    const names = new Map();
    for (const [, name, value] of source.matchAll(/\bconst\s+(\w+)\s*=\s*["'`](\w+)["'`]/g)) {
      names.set(name, value);
    }
    // Every helper call reads a credential, even when a computed name cannot
    // be resolved here. Only report setting identifiers, never their values.
    for (const [, literal, variable] of source.matchAll(/\bserviceSecret\s*\(\s*[\w.]+\s*,\s*(?:["'`](\w+)["'`]|(\w+))?/g)) {
      const key = literal ?? names.get(variable);
      hits.push(key && sensitive.test(key) ? "setting " + key : "service credential");
    }
    const env = /\benv\s*(?:\??\.\s*(\w+)|\[\s*(?:["'`](\w+)["'`]|(\w+)))/g;
    for (const [, property, literal, variable] of source.matchAll(env)) {
      const key = property ?? literal ?? names.get(variable);
      if (!key) hits.push("computed setting");
      else if (sensitive.test(key)) hits.push("setting " + key);
    }
    for (const [, keys] of source.matchAll(/\{([^{}]+)\}\s*=\s*(?:(?:process|import\.meta)\.)?env\b/g)) {
      for (const key of keys.split(",")) {
        const name = key.trim().split(/[:=\s]/)[0];
        if (sensitive.test(name)) hits.push("setting " + name);
      }
    }
  }
  return hits;
}

export function inventory() {
  const files = execFileSync("/usr/bin/git", ["ls-files", "-z"], { encoding: "utf8" });
  const result = [];
  for (const path of files.split("\0").filter(Boolean)) {
    const source = /\.[cm]?[jt]sx?$|package\.json$/.test(path) ? readFileSync(path, "utf8") : "";
    for (const hit of findings(path, source)) result.push(path + " " + hit);
  }
  return result;
}

export function changes(actual, remaining) {
  const counts = new Map();
  for (const row of remaining) counts.set(row, (counts.get(row) ?? 0) + 1);
  const errors = [];
  for (const row of actual) {
    if (counts.get(row)) counts.set(row, counts.get(row) - 1);
    else errors.push("Unexpected server dependency or route: " + row);
  }
  for (const [row, count] of counts) if (count) errors.push("Remove obsolete entry: " + row);
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const remaining = JSON.parse(readFileSync(new URL("./static-client-remaining.json", import.meta.url)));
  const errors = changes(inventory(), remaining);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  }
}
