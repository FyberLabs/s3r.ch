import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { installJsdomReactEnv } from "./jsdom-react-test-env";

test("agent and task actions never submit the full Squad roster form", async t => {
  installJsdomReactEnv(t);
  const previous = process.env.NEXT_PUBLIC_SEA_AUTH_ORIGIN;
  process.env.NEXT_PUBLIC_SEA_AUTH_ORIGIN = "";
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SEA_AUTH_ORIGIN;
    else process.env.NEXT_PUBLIC_SEA_AUTH_ORIGIN = previous;
  });
  const { render, cleanup, fireEvent } = await import("@testing-library/react");
  t.after(cleanup);
  const pair = { pub: "owner", priv: "", epub: "", epriv: "" };
  const read = t.mock.fn(async () => pair.pub);
  await t.mock.module("./squad-owner-journal.ts", { namedExports: {
    createSquad: async () => ({ principal: pair.pub, forum: "forum" }),
    readSquadOwner: read,
  } });
  const { SquadOwnerPanel } = await import("../components/SquadOwnerPanel");
  const ui = render(createElement(SquadOwnerPanel, { pair }));
  fireEvent.change(ui.getByLabelText("Squad name"), { target: { value: "Project" } });
  fireEvent.click(ui.getByText("Create squad"));
  fireEvent.click(await ui.findByText("Refresh roster"));
  const access = await ui.findByRole("region", { name: "Agent access" });
  assert.equal(access.closest("form"), null);
  fireEvent.change(ui.getByLabelText("Bot ID"), { target: { value: "bot" } });
  fireEvent.change(ui.getByLabelText("Agent SEA public key"), { target: { value: "agent" } });
  fireEvent.click(ui.getByText("Delegate a local task"));
  for (const button of access.querySelectorAll("button")) {
    assert.equal(button.form, null);
    assert.equal(button.type, "button");
  }
  fireEvent.click(ui.getByText("Link account"));
  await ui.findByText(/Missing or invalid NEXT_PUBLIC_SEA_AUTH_ORIGIN/);
  assert.equal(read.mock.callCount(), 1);
  assert.equal(ui.getByRole("region", { name: "Agent access" }), access);
});
