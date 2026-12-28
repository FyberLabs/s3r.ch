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
});
