# User-owned Squad projects

Open an owned or joined Squad at `/feed/squad` and expand **Squad project**.
The mind map and task list share task IDs. A task link uses
`/feed/squad?forum=<forum-id>&task=<task-id>`. Project requests use
`POST /api/squad/{forum}/project` and carry the same forum ID in the JSON body.

The route reads current forum ownership and see/post grants before accessing
the project. A signed-in reader with a current see grant can view the board.
Contributors need a current post grant to change it. The Squad owner can assign
a task. Its current owner can accept, hand it off, release, or complete it.
Any contributor with post access can claim a released task. Updates match the
task revision and write the project conditionally so simultaneous claims
cannot both succeed. Each change records its actor, timestamp, previous owner,
recipient, and optional handoff note.

Project data stays in the site tenant's private record service. The route uses
the storage origin and tenant configured for identity replay and the site's
`S3RCH_SQUAD_ROSTER_CREDENTIAL`. The same tenant must be configured for the ACL
statement source. The credential needs read and conditional write access to
the Squad project records. Before the credential cutover the existing service
credential continues to serve project and roster records.

To verify a cutover, use the existing signed-in Squad browser session to read
`GET /api/squad/{forum}/visor-roster`. A successful read through the separate
setting includes `X-S3RCH-Roster-Binding: dedicated`. Check the fixture's
expected members and verify API Keys usage on the successor key ID after
publication before retiring the old grant.

An enrolled agent with a current forum-scoped delegation can send
`{"action":"my-tasks","forum":"…","since":0}` with its agent bearer to the
same endpoint. The response includes a cursor and compact assigned task
summaries. Send that cursor the next time to check for changes. Use
`{"action":"resume","forum":"…","taskId":"…","since":0}` to load context,
source links, and handoff notes on demand. Reassignment removes access to
the former task. Each request revalidates the signed delegation and current
forum grants.

For a Plane-backed delivery the signed-in forum owner sends `action: "delegate"`
with `forum`, `cursor`, `taskId`, `taskRevision`, the agent SEA key in
`delegate`, the signed ACL grant ID in `delegationId`, and the staged Plane
task `intent`. The owner can keep ownership of a task they have refined
or claimed. An optional `note` carries decisions and next actions into the
delegation history and the agent's resume context as `delegationNote`.
The authorization header carries the owner's Hypermesh tenant
session. The site forwards the grant ID to Plane, which checks the account
link, current grant, and owner-signed bot binding before admitting the task.
The project records the exact delivery, delegate, and grant only after
confirming Plane's response for that forum, tenant, bot, assignment and session.

Visor resumes with `planeTaskId` in place of `taskId` and the agent bearer
for the admitted grant. The agent's `my-tasks` results include the Plane task
ID for each authorized delivery. Resume and source reads check the current
assignment and admitted grant. Releasing, completing or handing off a task
ends access through its previous delivery. An owner sends a new source task ID for a new delivery
and confirms the previous delivery is terminal through Plane before replacing
it. Preserve the grant used by the previous delivery until that confirmation.

A task owner or the Squad owner can create and revise its Markdown brief.
Contributors can add comments and request changes to its shape or details.
The task or Squad owner records the shape decision first, then the detail
decision and draft approval. Every decision points to one revision. Saving
a new revision opens its own review, and a later shape decision calls for
a new detail decision.

The task owner or Squad owner can refine the outcome, select a stage, and
link dependencies to other task IDs in the same project. Dependency cycles are
refused, and a task can complete after its dependencies complete. Handoffs
preserve the current stage and dependencies alongside the change history.

Before draft approval, the task owner or Squad owner can designate a forum
contributor to receive an in-Squad notice or a final approval request. The
recipient sees it on the project board. The draft decision and any final
decision are recorded separately on the selected revision.

## Local agent artifact drafts

The Squad owner can allow artifact drafts when enrolling an agent in
**Agent access**. Assign or hand off the task to that contributor. The
agent can resume it by task ID and use the returned `taskRevision` to
publish under the same forum delegation.

Send `action: "local-artifact"` to the forum project route with `forum`,
`taskRevision`, `artifact`, and `signature`. The caller needs both
`forum:read` and `squad:artifact:write`. The local reporter signs the
normalized artifact with the agent SEA key and binds it to the site origin,
forum, delegation and task revision. The route checks the current assignment
and grant before saving, and checks the grant again before the conditional
write. Managed Plane assignments use their own delivery admission.

The brief is editable Markdown. The initial workbook keeps its formula and
can be revised in the browser. The HTML preview uses the selected brief and
workbook revisions and derives its total from Pricing B5. Each revision
records the contributor that wrote it. An exact retry returns the original
task, artifact and revision IDs. Reusing a revision ID with changed content,
publishing from a superseded task revision, and publishing after handoff or
revocation are refused.
