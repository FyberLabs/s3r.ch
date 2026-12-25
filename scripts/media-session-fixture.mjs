// Only the isolated esbuild browser fixture supplies this in-memory identity.
export function mediaSessionFixture(principal) {
  return {
    name: "media-session-fixture",
    setup(builder) {
      builder.onLoad({ filter: /\/lib\/spanopticon\.ts$/ }, () => ({
        contents: "export const spanFetch = fetch.bind(globalThis);",
      }));
      builder.onLoad({ filter: /\/identity\/browser-login\.ts$/ }, () => ({
        contents: `const key = ${JSON.stringify(principal)};
          export function mediaSession() {
            return {enabled:true, principal:key, currentKey:key, expiresAt:Date.now()+120000};
          }`,
      }));
    },
  };
}
