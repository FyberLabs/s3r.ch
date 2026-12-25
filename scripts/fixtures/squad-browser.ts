import { unzipSync, strFromU8 } from "fflate";
import { createSeaPair } from "../../lib/identity/sea";
import { squadForumBootstrapRows } from "../../lib/squad-forum-bootstrap";
import { seaPairSigningSecret } from "../../lib/forum-drawer-browser";
import { finishForumRotation } from "../../lib/identity/forum-rotation-client";
import { briefDigest, isBriefMarkdown } from "../../lib/squad-brief";
import { exportPricingWorkbook } from "../../lib/workbook-xlsx";

export async function exerciseSquad() {
  if ("Buffer" in globalThis) throw Error("Expected a browser without Node globals");
  const pair = await createSeaPair();
  const at = Math.floor(Date.now() / 1000);
  const rows = await squadForumBootstrapRows(pair, at, pair.pub);
  const secret = seaPairSigningSecret(pair);
  if (secret?.length !== 48) throw Error("Invalid drawer signing key");
  secret.fill(0);
  let confirmed = false;
  await finishForumRotation(pair.pub, pair, new AbortController().signal, () => {}, async () => true,
    async (_, init) => {
      const request = JSON.parse(String(init?.body));
      if (!request.signatures) return Response.json({ completeThrough: at, rows: [], history: { accounts: [] } });
      confirmed = request.issuedAt === at && request.signatures.length === 0;
      return Response.json({ complete: confirmed });
    });
  const limit = "€".repeat(4096);
  const book = exportPricingWorkbook({ quantity: 2, unitPriceCents: 150, discountBps: 0 });
  const sheet = strFromU8(unzipSync(book)["xl/worksheets/sheet1.xml"]);
  return {
    signed: rows.length === 3 && rows.every(row => row.record.sig && row.record.sig !== "pending"),
    confirmed,
    bounded: isBriefMarkdown(limit) && !isBriefMarkdown(limit + "a"),
    digest: briefDigest("abc"),
    formula: sheet.includes("<f>ROUND(B2*B3*(1-B4),2)</f><v>3.00</v>"),
  };
}
