# Connect the static client

The site is a static Vite + React 19 client on Workers Assets with zero API
routes; see [static client](features/static-client.md). Account sign-in:
[oauth-idp.md](oauth-idp.md).

Register the public browser client and its exact return URL with the tenant. Configure the public issuer, client ID, service origins and tenant ID at build time. Allow the site origin on the services that accept browser requests. Publish only the generated assets. Keep the bootstrap peer, service credentials, data recovery and token issuance with the network operator.
