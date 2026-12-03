# Visor companion set to Squad forum binding

Send `POST /api/squad/{forum}/visor-companion` with a current agent bearer
issued for that forum and narrowed to `squad:visor-companion:resolve`.
The bearer must name the current forum owner as the delegator and its
agent must still have forum read access. The forum is a minted object ID.

Send the version, evaluation time, site tenant, machine ID, set ID, set
generation, and current members:

```json
{
  "version": 1,
  "evaluatedAt": 1700000000,
  "tenant": "<site tenant UUID>",
  "machineId": "<machine UUID>",
  "setId": "<set UUID>",
  "setGeneration": "<generation UUID>",
  "members": []
}
```

A companion member has `role: "companion"`, a SEA `principal`, and UUID
`companion`, `session`, and `generation` fields. Other participants send
`role: "external"` and their own SEA `principal`. The site rechecks current
forum access for each member. A removed companion generation cannot be
restored by retrying a stale request.

The response names the exact forum and set, the admitted roster, and the
credential-free `/feed/squad?forum=<forum-id>` destination. Open that
destination with the person's signed-in browser. The service stores the
set fence using the site's existing tenant record credential.


The tenant record store reserves a bounded slot for each distinct
forum, owner and machine combination. Reuse the same machine UUID on a
registered desktop. A slot is retained with its generation fence so a
retired allocation cannot be reintroduced by replay. A new registration
consumes one of the tenant's 256 slots and one of the owner's 16 slots.

The signed-in Squad shows **Visor participants** from the latest registered
set on each machine for that forum. Open the Nest again after changing the set to
publish its current members. An already open Squad refreshes the list while
its browser session is connected. A companion disappears when its latest set
omits it, unless another current set still names that principal. External
participants appear with their own principal and current forum grant.

The browser reads this roster with its own SEA session. The site checks the
viewer and each participant against current forum authority. The response
contains only the forum ID, participant principals and roles. Existing sets
populate this display on their next successful Nest resolution.
