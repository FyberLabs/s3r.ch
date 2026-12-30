# Static Squad owner

After creating a Squad on /feed/squad, refresh its roster. The TEST status
control appears for the unlocked owner after verifying the signed journal.
The client checks that journal again before dispatch and before showing the
result. The Visor host supplies the assignment and prompts for approval.
Refreshing the roster removes the previous result. This step does not enroll
an agent, link an account or create a task.

## Squad decision timing

The browser verifies that the roster’s `completeThrough` matches the
requested `evaluatedAt`. See [Squad decision deadlines](https://github.com/hyperme-sh/docs/blob/main/design/squad-agent-workers.md#squad-decision-deadlines) for roster freshness and delegation updates.
Login refresh keeps its own timing rules in `authoritySecond`.
