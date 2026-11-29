/** CI child preload only: same-process session principal resolver for built Next terminal tests. */
globalThis.__s3rchSessionPrincipalResolverForTests = async (currentKey) => ({
  ok: true,
  principal: currentKey,
});