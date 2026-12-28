import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { installJsdomReactEnv } from "./jsdom-react-test-env";

test("roster refresh hides and disables the same assignment form until ownership returns", async t => {
  installJsdomReactEnv(t);
  const { render, fireEvent, cleanup } = await import("@testing-library/react");
  t.after(cleanup);
  const { VerifiedSquadAccess } = await import("../components/SquadOwnerPanel");
  const pair = { pub: "owner", priv: "", epub: "", epriv: "" };
  const squad = { principal: "owner", forum: "forum" } as Parameters<typeof VerifiedSquadAccess>[0]["squad"];
  const view = (owner: string) => createElement(VerifiedSquadAccess, { owner, pair, squad });
  const ui = render(view(pair.pub));
  const input = ui.getByLabelText("Bot ID") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "selected-bot" } });
  for (const owner of ["", "other"]) {
    ui.rerender(view(owner));
    assert.equal(input.matches(":disabled"), true);
    assert.ok(input.closest("fieldset")?.hidden);
  }
  ui.rerender(view(pair.pub));
  assert.equal(ui.getByLabelText("Bot ID"), input);
  assert.equal(input.value, "selected-bot");
  assert.equal(input.matches(":disabled"), false);

  const agent = ui.getByLabelText("Agent SEA public key") as HTMLInputElement;
  fireEvent.change(agent, { target: { value: "selected-agent" } });
  fireEvent.click(ui.getByText("Delegate a local task"));
  for (const label of ["Device ID", "Assignment ID", "Visor session ID", "Workspace path",
    "Model destination", "Task instructions", "Maximum output tokens"]) {
    fireEvent.change(ui.getByLabelText(label), { target: { value: "32" } });
  }
  // Without a session the submission remains unconfirmed and can be retried.
  fireEvent.click(ui.getByText("Delegate task"));
  await ui.findByText("Retry same task");
  assert.ok(input.readOnly && agent.readOnly);
  ui.rerender(view(""));
  ui.rerender(view(pair.pub));
  assert.ok(ui.getByText("Retry same task"));
  fireEvent.click(ui.getByText("Clear form without cancelling work"));
  assert.ok(!input.readOnly && !agent.readOnly);
});
