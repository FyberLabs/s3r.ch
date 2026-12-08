import assert from "node:assert/strict";
import test from "node:test";
import { fireEvent, render, within } from "@testing-library/react";
import { createElement, useState } from "react";
import { renderToString } from "react-dom/server";
import { SignInOptions } from "../components/SignInOptions";
import { installJsdomReactEnv } from "./jsdom-react-test-env";

test("browser wallet accepts the first click after the landing page hydrates", (t) => {
  installJsdomReactEnv(t);
  const signed = t.mock.fn();
  function WalletSignIn() {
    const [connected, setConnected] = useState(false);
    return createElement(SignInOptions, {
      connected, address: "", pending: false, walletConnectAvailable: false, smartWalletAvailable: false,
      useExistingWallet: false, providers: [],
      onConnect: () => setConnected(true),
      onWalletConnect() {}, onPasskeyWallet() {}, onSignIn: signed, onUseExisting() {}, onDeclineExisting() {},
    });
  }
  const view = createElement(WalletSignIn);
  const landing = document.getElementById("root")!;
  landing.innerHTML = renderToString(view);
  const connect = within(landing).getByRole<HTMLButtonElement>("button", { name: /Browser wallet/ });
  assert.equal(connect.disabled, true);

  const ui = render(view, { container: landing, hydrate: true });
  try {
    assert.equal(ui.getByRole("button", { name: /Browser wallet/ }), connect);
    assert.equal(connect.disabled, false);
    fireEvent.click(connect);
    fireEvent.click(ui.getByRole("button", { name: "Sign in with wallet", exact: true }));
    assert.equal(signed.mock.callCount(), 1);
  } finally {
    ui.unmount();
  }
});
