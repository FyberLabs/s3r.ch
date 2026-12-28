export type Assignment = {
  bot: string; agent: string; device: string; assignment: string; session: string;
};
export type LocalTask = Assignment & {
  source: string; operation: string; workspace: string; destination: string; prompt: string; limit: number;
};

async function taskId(tenant: string, forum: string, source: string) {
  const payload = JSON.stringify(["s3rch-forum-intent-v1", tenant, forum, source]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const bytes = new Uint8Array(hash, 0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") +
    b.toString(16).padStart(2, "0")).join("");
}

export async function localIntent(tenant: string, forum: string, task: LocalTask, delegation: string,
  action?: "pause" | "resume") {
  const id = await taskId(tenant, forum, task.source);
  const common = { version: 1, forum_id: forum, delegation_id: delegation,
    source_task_id: task.source, assignment_id: task.assignment, session_id: task.session };
  if (action) return { id, body: { ...common, action } };
  const submission = new TextEncoder().encode(JSON.stringify({ version: 1, tenant_id: tenant,
    bot_id: task.bot, device_id: task.device, assignment_id: task.assignment, session_id: task.session,
    task_id: id, operation_id: task.operation, class: "coding", destination: task.destination,
    prompt: task.prompt, max_output_tokens: task.limit }));
  if (submission.length > 48000) throw Error("Task too large");
  return { id, body: { ...common, principal: task.agent, kind: "local", workspace: task.workspace,
    submission_base64: btoa(String.fromCharCode(...submission)) } };
}
