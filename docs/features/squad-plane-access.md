# Account linking and bot binding

On the static Squad page, create a Squad and refresh the roster. Agent access
appears for its verified owner. Link account requests a Plane challenge and
signs it with the unlocked SEA key. Bind bot signs the forum, bot ID and agent
public key. A new binding replaces the active binding for that bot and forum.

The browser sends the current owner bearer to the existing HTTPS API origin
configured by NEXT_PUBLIC_SEA_AUTH_ORIGIN. Plane must accept this tenant
session and enable its account-link issuer. Plane verifies the JWT and
signatures. Both writes recheck roster ownership and session continuity.
No service credential is supplied. Binding does not create an ACL delegation.

See [Plane's delegation contract](https://github.com/hyperme-sh/plane/blob/main/products/hypermesh/docs/squad-forum-delegation.md).
