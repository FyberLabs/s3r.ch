import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";

async function openContacts(page: Page, origin: string) {
  if (page.url() !== origin + "/contacts") {
    await page.getByRole("link", { name: "Contacts", exact: true }).click();
    await page.waitForURL(origin + "/contacts");
  }
  await page.getByRole("button", { name: "Open my contacts", exact: true }).click();
  await page.getByRole("region", { name: "Accepted contacts", exact: true }).waitFor();
}

/** Exercise the native Contacts UI with two enrolled TEST principals. Only the
 * expected message is retained by the runner. The app owns its encryption. */
export async function prepareDeviceTransferContactHistory(input: {
  source: Page; peer: Page; origin: string; principal: string; peerPrincipal: string;
}) {
  const { source, peer, origin, principal, peerPrincipal } = input;
  assert.notEqual(principal, peerPrincipal);
  await openContacts(source, origin);
  await openContacts(peer, origin);
  await peer.getByRole("button", { name: "Enable contact requests", exact: true }).click();
  await peer.getByText("Contact requests are enabled for seven days.", { exact: true }).waitFor();

  const introduction = "TEST device transfer contact " + randomUUID();
  await source.getByLabel("Contact account", { exact: true }).fill(peerPrincipal);
  await source.getByLabel("Introduction", { exact: true }).fill(introduction);
  await source.getByRole("button", { name: "Send contact request", exact: true }).click();
  await source.getByText("Contact request sent.", { exact: true }).waitFor();
  await peer.getByRole("button", { name: "Refresh contacts", exact: true }).click();
  const request = peer.getByRole("region", { name: "Contact requests", exact: true })
    .getByRole("article").filter({ hasText: introduction });
  await request.getByText(principal, { exact: true }).waitFor();
  await request.getByRole("button", { name: "Accept", exact: true }).click();
  await peer.getByRole("region", { name: "Accepted contacts", exact: true })
    .getByRole("button", { name: principal, exact: true }).waitFor();

  await source.getByRole("button", { name: "Refresh contacts", exact: true }).click();
  await source.getByRole("button", { name: peerPrincipal, exact: true }).click();
  const message = "TEST encrypted history " + randomUUID();
  await source.getByLabel("Message", { exact: true }).fill(message);
  await source.getByRole("button", { name: "Send message", exact: true }).click();
  await source.getByRole("region", { name: "Contact conversation", exact: true })
    .getByText(message, { exact: true }).waitFor();

  await source.getByRole("link", { name: "Add another device / receive identity", exact: true }).click();
  await source.waitForURL(origin + "/identity/devices");

  return async function assertIdentityAndAccess({ receiver, imported }: { receiver: Page; imported: boolean }) {
    if (!imported) {
      assert.equal(await receiver.getByRole("heading", { name: "Saved identity", exact: true }).count(), 0);
      return;
    }
    await receiver.waitForFunction(async expected => {
      const response = await fetch("/api/identity/sea/session", { cache: "no-store", redirect: "error" });
      if (!response.ok) return false;
      const session = await response.json();
      return session.enabled === true && session.principal === expected;
    }, principal, { polling: 500 });
    await openContacts(receiver, origin);
    await receiver.getByRole("button", { name: peerPrincipal, exact: true }).click();
    await receiver.getByRole("region", { name: "Contact conversation", exact: true })
      .getByText(message, { exact: true }).waitFor();
    const statuses = await receiver.evaluate(async ({ principal, peerPrincipal }) => {
      async function status(owner: string) {
        const response = await fetch("/api/contacts/read", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ owner, kind: "vault", evaluatedAt: Math.floor(Date.now() / 1000) }),
          credentials: "same-origin", redirect: "error",
        });
        await response.body?.cancel();
        return response.status;
      }
      return { own: await status(principal), peer: await status(peerPrincipal) };
    }, { principal, peerPrincipal });
    assert.deepEqual(statuses, { own: 200, peer: 400 }, "Contacts must serve only the receiver's private vault");
  };
}
