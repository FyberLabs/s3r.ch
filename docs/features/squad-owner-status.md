# Squad owner status

[HM-023](https://github.com/hyperme-sh/docs/blob/main/planning/roadmap.md)
starts with one delegated task. The host binds a negotiated Conductor client
to the existing signed assignment and current forum graph. The reader checks
ownership before and after the call. Plane retains final authority.

On account, forum or assignment changes clear the displayed status and call
`select(null)` before selecting a new binding. Ignore discarded replies.
Only the source task ID goes into the read. Show the forum, status, desired
state and short activity reference. No retries, controls or Code Mode are
enabled.

## TEST panel

On https://test.s3r.ch the linked forum owner can select **Check status** in
the Squad header. The page uses the current verified forum graph and clears
results on changes to the account, owner or forum. A missing host shows an
unavailable message. Approval is per read in Visor.

Load the optional Chromium extension in extensions/squad-owner and use its ID
with the [Visor Linux host](https://github.com/hyperme-sh/visor/pull/506).
Only the top-level TEST site can use this extension. The page passes the
current forum and public principal. The host matches its existing assignment
and returns public task references and an opaque binding. The second message
requests that read alone. It carries no Visor session ID, bearer or secret.
The host checks the binding and returns only the scoped status or a refusal.
No site API, background task reads, production route or Code Mode is enabled.

While awaiting approval or displaying a result, the panel checks only the
local binding ID every three seconds. It clears a changed or missing binding
and expires the display after one minute. Snapshot refreshes hide results
until the current identity and owner are verified again.
