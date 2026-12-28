# Squad owner status

[HM-023](https://github.com/hyperme-sh/docs/blob/main/planning/roadmap.md)
starts with one delegated task. The host binds a negotiated Conductor client
to the existing signed assignment and current forum graph. The reader checks
ownership before and after the call. Plane retains final authority.

On account, forum or assignment changes clear the displayed status and call
`select(null)` before selecting a new binding. Ignore discarded replies.
Only the source task ID goes into the read. Show the forum, status, desired
state and short activity reference. No retries, controls or Code Mode are
enabled. This first change defines the client contract and synthetic tests.
Host attachment and rendering remain under [#947](https://github.com/FyberLabs/s3r.ch/issues/947).
