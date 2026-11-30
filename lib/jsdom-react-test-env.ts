/** jsdom + React act wiring for component tests (not imported by production). */
import { JSDOM } from "jsdom";
import type { TestContext } from "node:test";

export function installJsdomReactEnv(t: TestContext, url = "https://test.s3r.ch/feed") {
  const dom = new JSDOM("<!DOCTYPE html><html><body><div id='root'></div></body></html>", {
    url,
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const globals = globalThis as typeof globalThis & {
    window: typeof window;
    document: Document;
    navigator: Navigator;
    HTMLElement: typeof HTMLElement;
    SVGElement: typeof SVGElement;
    Element: typeof Element;
    Node: typeof Node;
    Text: typeof Text;
    customElements: CustomElementRegistry;
    location: Location;
    history: History;
    localStorage: Storage;
    sessionStorage: Storage;
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  globals.window = window as typeof globals.window;
  globals.document = window.document;
  globals.HTMLElement = window.HTMLElement;
  globals.SVGElement = window.SVGElement;
  globals.Element = window.Element;
  globals.Node = window.Node;
  globals.Text = window.Text;
  globals.customElements = window.customElements;
  globals.location = window.location;
  globals.history = window.history;
  globals.localStorage = window.localStorage;
  globals.sessionStorage = window.sessionStorage;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(() => {
    dom.window.close();
    delete globals.IS_REACT_ACT_ENVIRONMENT;
  });
  return dom;
}