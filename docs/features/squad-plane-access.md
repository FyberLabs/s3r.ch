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

Approve agent signs a 24-hour forum read delegation. Revoke agent signs
revocations for that agent's active grants in this forum. Both actions read
the ACL delegation snapshot for the created Squad scope, then append against
its fence. A refused or stale append is never reported as success.
Plane derives the journal from the minted forum. Edge supplies the tenant. The browser uses NEXT_PUBLIC_MEDIA_TENANT_ID for signed Plane actions and NEXT_PUBLIC_SEA_AUTH_ORIGIN for API requests. Grants and revocations use the derived Squad key and retain the original principal.

For a local Visor assignment, enter its device, assignment and session IDs,
the absolute workspace path, model destination, instructions and output limit.
Delegate task submits one bounded local coding request. Retry keeps the same
source and operation IDs. Pause and resume control the assignment. All three
require one current matching grant and a response bound to the same task,
agent and assignment. Clearing the form discards the local reference only.
No worker grant, lease or remote execution is created by the form.

Agent access and task controls are outside the roster form. Only the roster
form submits a refresh. Changing assignment fields leaves the verified panel
mounted.
