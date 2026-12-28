const origin = "https://test.s3r.ch";
window.addEventListener("message", async event => {
  if (event.origin !== origin || event.source !== window ||
      event.data?.channel !== "squad-owner-v1" || event.ports.length !== 1) return;
  const port = event.ports[0];
  try {
    port.postMessage(await chrome.runtime.sendMessage(event.data.request));
  } catch {
    port.postMessage({ unavailable: true });
  } finally {
    port.close();
  }
});
