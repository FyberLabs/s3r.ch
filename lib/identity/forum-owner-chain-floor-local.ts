import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ForumOwnerChainFloor } from "./forum-owner-chain";
import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { floorsEqual, floorNeverRegresses } from "./forum-owner-chain-floor-order";

type OnDisk = {
  v: 1;
  floors: Record<string, ForumOwnerChainFloor>;
  required: string[];
};

function parseOnDisk(raw: string): OnDisk {
  const doc = JSON.parse(raw) as OnDisk;
  if (doc.v !== 1 || typeof doc.floors !== "object" || !Array.isArray(doc.required)) throw new Error("bad floor file");
  return doc;
}

function emptyDisk(): OnDisk {
  return { v: 1, floors: {}, required: [] };
}

/** Local durable high-water store (atomic rename). Authoritative for Gun-trust model. */
export function createLocalFileForumOwnerChainFloorStore(filePath: string): ForumOwnerChainFloorStore {
  let disk = emptyDisk();
  let loaded = false;
  const load = () => {
    if (loaded) return;
    try {
      disk = parseOnDisk(readFileSync(filePath, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      disk = emptyDisk();
    }
    loaded = true;
  };
  const persist = () => {
    ensureDir(dirname(filePath));
    const tmp = `${filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(disk));
    renameSync(tmp, filePath);
  };
  return {
    get(principal) {
      load();
      const row = disk.floors[principal];
      return row ? Object.freeze({ ...row }) : null;
    },
    requireFloor(principal) {
      load();
      return disk.required.includes(principal) && !disk.floors[principal];
    },
    advance(principal, expectedPrev, next) {
      load();
      const stored = disk.floors[principal] ?? null;
      if (!floorsEqual(stored, expectedPrev)) return false;
      if (!floorNeverRegresses(expectedPrev, next)) return false;
      if (floorsEqual(stored, next)) {
        disk.required = disk.required.filter(p => p !== principal);
        persist();
        return true;
      }
      disk.floors[principal] = Object.freeze({ minSeq: next.minSeq, headSeq: next.headSeq, headId: next.headId });
      disk.required = disk.required.filter(p => p !== principal);
      persist();
      return true;
    },
    markFloorRequired(principal: string) {
      load();
      if (!disk.required.includes(principal)) {
        disk.required.push(principal);
        persist();
      }
    },
  };
}

function ensureDir(dir: string) {
  mkdirSync(dir, { recursive: true });
}

export function defaultForumOwnerChainFloorPath(): string {
  const configured = process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_PATH?.trim();
  if (configured) return configured;
  const data = process.env.GUN_FILE
    ? dirname(process.env.GUN_FILE)
    : `${process.cwd()}/data`;
  return `${data}/owner-chain-floors.json`;
}