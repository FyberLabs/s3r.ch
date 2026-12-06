require("node:diagnostics_channel").channel("s3rch.terminal.rejection").subscribe(({ error }) => {
  console.error("CI terminal rejection:", error);
});
require("node:diagnostics_channel").channel("s3rch.terminal.initialization").subscribe(({ error }) => {
  console.error("CI terminal initialization:", error);
});
// CI child process only. No real Auth, replay, storage or telemetry endpoints.
const { createHmac, randomUUID } = require("node:crypto");
const raw = process.env.S3RCH_NIGHTLY_RUN_CONFIG;
let config; try { config = JSON.parse(raw); } catch {}
const floors = new Map();
globalThis.fetch = async (url, init = {}) => {
  const request = new Request(url, { ...init, duplex: "half" });
  const target = request.url;
  if (target === "https://api.test.hyperme.sh/auth/nightly-run/v1/command" && config) {
    const body = await request.text(), command = JSON.parse(body), headers = request.headers;
    if (headers.get("X-Nightly-Owner-Signature") !== createHmac("sha256", Buffer.from(config.ownerKey, "hex")).update(body).digest("hex")) throw Error("Invalid owner signature");
    const suite = command.action === "admit" ? command.grant === "c".repeat(64) ? "flags-s3rch-browser" : command.grant === "f".repeat(64) ? "s3rch-device-transfer" : null : command.run?.endsWith("-s3rch-device-transfer") ? "s3rch-device-transfer" : "flags-s3rch-browser";
    if (!suite) return new Response(null, { status: 403 });
    await new Promise(resolve => setTimeout(resolve, suite === "flags-s3rch-browser" ? 8 : 2));
    const base = { version: 1, owner: "s3rch", run: "1-1-" + suite, generation: (suite === "flags-s3rch-browser" ? "e" : "d").repeat(64) };
    if (command.action === "admit") return Response.json({ ...base, scope: config.scopes[suite], operation: randomUUID() });
    if (command.action === "complete") return Response.json({ ...base, operation: command.operation, completed: true });
    return Response.json({ ...base, active: true });
  }
  const statementPath = "https://api.test.hyperme.sh/api/v1/acl/sociacl/statements/forum/";
  const hasStatementCredential = () => request.method === "POST" &&
    request.headers.get("X-Api-Key") === "dedicated-replay" &&
    request.headers.get("X-Tenant-ID") === "55555555-5555-5555-5555-555555555555";
  if (target === statementPath + "owner-chain-resolve") {
    if (!hasStatementCredential()) return new Response(null, { status: 403 });
    const { evaluatedAt, key } = await request.json();
    if (evaluatedAt !== Math.floor(Date.now() / 1000)) return new Response(null, { status: 409 });
    const pubs = String(process.env.S3RCH_TERMINAL_SEA_PUBS || "").split(",").filter(Boolean);
    const rotated = key === process.env.TERMINAL_FLOOR_SIGNER;
    if (!rotated && !pubs.includes(key)) return Response.json({ evaluatedAt, principal: null });
    const principal = rotated ? process.env.TERMINAL_FLOOR_PRINCIPAL : key;
    const before = floors.get(principal) ?? null;
    if (rotated && before === null) {
      floors.set(principal, { minSeq: 0, headSeq: 1, headId: process.env.TERMINAL_FLOOR_HEAD });
      console.log("CI ACL floor advanced");
    } else if (rotated) {
      console.log("CI ACL floor read back");
    }
    return Response.json({ evaluatedAt, principal, fence: "a".repeat(64), before, floor: floors.get(principal) ?? null });
  }
  const floorPath = statementPath + "owner-chain-floor";
  if (target.startsWith(floorPath)) {
    if (!hasStatementCredential()) {
      return new Response(null, { status: 403 });
    }
    const body = await request.json();
    const floor = principal => floors.get(principal) ?? null;
    if (target === floorPath + "-read") return Response.json({ initialized: true, floor: floor(body.principal) });
    if (target === floorPath + "s-read") return Response.json({ initialized: true, floors: body.principals.map(floor) });
    const changes = target === floorPath + "s-advance" ? body.changes : [body];
    const equal = (a, b) => a === b || (a && b &&
      a.minSeq === b.minSeq && a.headSeq === b.headSeq && a.headId === b.headId);
    for (const { principal, expectedPrev, next } of changes) {
      const current = floor(principal);
      if (!equal(current, expectedPrev) || (current && (!next || next.minSeq < current.minSeq ||
          next.headSeq < current.headSeq || (next.headSeq === current.headSeq && next.headId !== current.headId)))) {
        return new Response(null, { status: 409 });
      }
    }
    for (const { principal, next } of changes) {
      if (next) floors.set(principal, next);
    }
    return Response.json({ ok: true });
  }
  if (target.endsWith("/api/v1/acl/sociacl/statements/forum/snapshot")) {
    const body = JSON.parse(await request.text());
    const at = typeof body.evaluatedAt === "number" ? body.evaluatedAt : Math.floor(Date.now() / 1000);
    const pubs = String(process.env.S3RCH_TERMINAL_SEA_PUBS || "").split(",").filter(Boolean);
    let overlay = {};
    if (process.env.S3RCH_TERMINAL_ACL_SNAPSHOT) {
      try { overlay = JSON.parse(process.env.S3RCH_TERMINAL_ACL_SNAPSHOT); } catch {}
    }
    const history = overlay.history ?? {
      completeThrough: at,
      links: [],
      accounts: pubs.map((principal) => ({
        principal,
        rotations: [],
        revocations: [],
        genesisEpubBindings: [],
      })),
    };
    return Response.json({
      snapshot: {
        completeThrough: at,
        rows: overlay.rows ?? [],
        history: { ...history, completeThrough: at },
      },
      fence: "a".repeat(64),
    });
  }
  if (target.startsWith("https://api.test.hyperme.sh/api/v1/storage/replays/")) return new Response(null, { status: 204 });
  console.error("CI unexpected owner transport:", request.method, target);
  throw Error("Unexpected external request in terminal CI fixture: " + target);
};
