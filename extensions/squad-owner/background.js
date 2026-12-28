chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      sender.origin !== "https://test.s3r.ch" || !["bind", "read"].includes(request?.op)) return false;
  const { op, owner, forum, source, binding } = request;
  if (![owner, forum].every(value => typeof value === "string" && value.length > 0 && value.length <= 512)) return false;
  if (op === "read" && ![source, binding].every(value => typeof value === "string" && value.length === 36)) return false;
  const message = op === "read" ? { op, owner, forum, source, binding } : { op, owner, forum };
  chrome.runtime.sendNativeMessage("sh.hyperme.squad_owner", message)
    .then(reply, () => reply({ unavailable: true }));
  return true;
});
