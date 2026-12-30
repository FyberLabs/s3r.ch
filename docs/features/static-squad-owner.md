# Static Squad owner

After creating a Squad on /feed/squad, refresh its roster. The TEST status
control appears for the unlocked owner after verifying the signed journal.
The client checks that journal again before dispatch and before showing the
result. The Visor host supplies the assignment and prompts for approval.
Refreshing the roster removes the previous result. This step does not enroll
an agent, link an account or create a task.

## Squad decision timing

Creation, roster reads and delegation snapshots use the current Unix second
without waiting for the next tick. The browser accepts a verified roster only
when its evaluation time matches the request and its age is at least zero
and less than ten seconds. Approval and revocation send the original snapshot
time and fence together. ACL can refuse earlier if authority expires.
Login refresh retains its own timing rules. See the
[ACL decision contract](https://github.com/hyperme-sh/acl-service/blob/main/docs/features/browser-graphs.md).

See [Squad decision deadlines](https://github.com/hyperme-sh/docs/blob/main/design/squad-agent-workers.md#squad-decision-deadlines) for the shared timing and commit rules.
