# User-owned Squad projects

Open an owned or joined Squad at `/feed/squad` and expand **Squad project**.
The mind map and task list share task IDs. A task link includes its ID in the
`task` query parameter. Project requests use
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
existing `S3RCH_SERVICE_CREDENTIAL`. The same tenant must be configured for
the ACL statement source. The credential needs read and conditional write
access to the Squad project records.
