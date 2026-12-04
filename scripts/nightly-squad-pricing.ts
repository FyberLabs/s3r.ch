import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";
import { TEST_SIGNUP_ORIGIN } from "../lib/identity/test-sea-signup";
import type { LocalArtifact } from "../lib/squad-local-artifact";
import type { PreviewView } from "../lib/squad-preview";
import type { WorkbookView } from "../lib/squad-workbook";

type Brief = Extract<LocalArtifact, { kind: "brief" }>["draft"];
type PricingCase = "squad-pricing-workbook-revised" | "squad-html-preview-revised";

export async function proveSquadPricing({ page, forum, brief, owner, agent, publish, recordCase }: {
  page: Page;
  forum: string;
  brief: Brief;
  owner: string;
  agent: string;
  publish: (artifact: LocalArtifact) => Promise<unknown>;
  recordCase: (name: PricingCase) => void;
}) {
  const endpoint = TEST_SIGNUP_ORIGIN + "/api/squad/" + forum + "/project";
  const { taskId } = brief;
  async function project<T>(data: object): Promise<T> {
    const response = await page.request.post(endpoint, {
      data: { forum, taskId, ...data }, headers: { Origin: TEST_SIGNUP_ORIGIN },
      maxRedirects: 0, timeout: 12_000,
    });
    try {
      assert.equal(response.status(), 200);
      return await response.json() as T;
    } finally {
      await response.dispose();
    }
  }

  const initial = { quantity: 10, unitPriceCents: 12_000, discountBps: 0 };
  const revised = { ...initial, discountBps: 1000 };
  const workbookId = randomUUID(), initialWorkbook = randomUUID(), editedWorkbook = randomUUID();
  const previewId = randomUUID(), initialPreview = randomUUID(), editedPreview = randomUUID();
  const copy = { title: "Partner offer", summary: "10 seats for 30 days.",
    highlights: [], nextStep: "Review the quote." };

  await publish({ kind: "workbook", draft: { taskId, artifactId: workbookId,
    revisionId: initialWorkbook, inputs: initial } });
  await publish({ kind: "preview", draft: { taskId, artifactId: previewId,
    revisionId: initialPreview, base: null, briefRevisionId: brief.revisionId,
    workbookRevisionId: initialWorkbook, copy } });

  const { workbook: edited } = await project<{ workbook: WorkbookView }>({
    action: "workbook-revise", revisionId: editedWorkbook, base: initialWorkbook, inputs: revised,
  });
  const { workbook: original } = await project<{ workbook: WorkbookView }>({
    action: "workbook-read", revisionId: initialWorkbook,
  });
  for (const [workbook, revision, parent, author, inputs, cents] of [
    [original, initialWorkbook, null, agent, initial, 120_000],
    [edited, editedWorkbook, initialWorkbook, owner, revised, 108_000],
  ] as const) {
    assert.equal(workbook.id, workbookId);
    assert.equal(workbook.taskId, taskId);
    assert.equal(workbook.current, editedWorkbook);
    assert.equal(workbook.sheet, "Pricing");
    assert.equal(workbook.totalCell, "B5");
    assert.equal(workbook.selected.id, revision);
    assert.equal(workbook.selected.parent, parent);
    assert.equal(workbook.selected.author, author);
    assert.equal(workbook.selected.formula, "ROUND(B2*B3*(1-B4),2)");
    assert.deepEqual(workbook.selected.inputs, inputs);
    assert.equal(workbook.totalCents, cents);
    assert.deepEqual(workbook.history.map(row => row.id), [initialWorkbook, editedWorkbook]);
  }
  recordCase("squad-pricing-workbook-revised");

  const originalQuote = {
    revision: initialPreview, parent: null, workbookRevision: initialWorkbook,
    workbookAuthor: agent, assumptions: initial, cents: 120_000, price: "$1,200.00",
  };
  const revisedQuote = {
    revision: editedPreview, parent: initialPreview, workbookRevision: editedWorkbook,
    workbookAuthor: owner, assumptions: revised, cents: 108_000, price: "$1,080.00",
  };
  async function checkPreview(quote: typeof originalQuote | typeof revisedQuote, current: string, newerWorkbook: boolean) {
    const { preview } = await project<{ preview: PreviewView }>({ action: "preview-read", revisionId: quote.revision });
    assert.equal(preview.id, previewId);
    assert.equal(preview.taskId, taskId);
    assert.equal(preview.current, current);
    assert.equal(preview.selected.id, quote.revision);
    assert.equal(preview.selected.parent, quote.parent);
    assert.equal(preview.selected.author, agent);
    assert.equal(preview.newerWorkbook, newerWorkbook);
    assert.equal(preview.newerBrief, false);
    assert.deepEqual(preview.selected.inputs, {
      brief: { artifactId: brief.artifactId, revisionId: brief.revisionId, author: agent },
      workbook: { artifactId: workbookId, revisionId: quote.workbookRevision, author: quote.workbookAuthor,
        sheet: "Pricing", cell: "B5", assumptions: quote.assumptions, cents: quote.cents },
    });
    assert.ok(preview.selected.html.includes('<output id="quote">' + quote.price + '</output>'));
    assert.deepEqual(preview.history.map(row => row.id),
      current === initialPreview ? [initialPreview] : [initialPreview, editedPreview]);
  }

  await checkPreview(originalQuote, initialPreview, true);
  await publish({ kind: "preview", draft: { taskId, artifactId: previewId,
    revisionId: editedPreview, base: initialPreview, briefRevisionId: brief.revisionId,
    workbookRevisionId: editedWorkbook, copy } });
  await checkPreview(revisedQuote, editedPreview, false);
  await checkPreview(originalQuote, editedPreview, true);
  recordCase("squad-html-preview-revised");
}
