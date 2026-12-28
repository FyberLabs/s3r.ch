import { useEffect, useRef, useState } from "react";
import type { SeaPair } from "@/lib/identity/sea";
import { ownerContext, planeOwner, squadFailure } from "@/lib/squad-plane-owner";
import type { LocalTask } from "@/lib/squad-local-task";

const fields = { device: "Device ID", assignment: "Assignment ID", session: "Visor session ID",
  workspace: "Workspace path", destination: "Model destination" };

export function SquadLocalTask({ pair, squad, agent, bot, task, setTask, disabled }: {
  task: LocalTask | undefined; setTask: (value: LocalTask | undefined) => void;
  pair: SeaPair; squad: Parameters<typeof ownerContext>[0]; agent: string; bot: string; disabled: boolean;
}) {
  const [form, setForm] = useState({ device: "", assignment: "", session: "", workspace: "", destination: "",
    prompt: "", limit: "" });
  const [taskResult, setTaskResult] = useState<{ id: string; desired: string; delegation: string }>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const limit = Number(form.limit);
  const ready = Object.values(form).every(value => value.trim()) && Number.isSafeInteger(limit) && limit > 0 && limit <= 32768;

  async function send(action?: "pause" | "resume") {
    if (busy || disabled || !ready || (action && !taskResult)) return;
    const input = task ?? { ...form, bot, agent, limit, operation: crypto.randomUUID(), source: crypto.randomUUID() };
    setTask(input);
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setFailed("");
    try {
      const owner = planeOwner(pair, squad.forum, ownerContext(squad),
        AbortSignal.any([request.signal, AbortSignal.timeout(15000)]));
      setTaskResult(await owner.task(input, action && taskResult ? { action, delegation: taskResult.delegation } : undefined));
    } catch (error) {
      setFailed(squadFailure(error, "Could not confirm the task. Check the assignment and agent access."));
    } finally {
      setBusy(false);
    }
  }

  return <details className="border-t border-rule pt-3">
    <summary>Delegate a local task</summary>
    <p>Use the active assignment from Visor. Pause and resume affect the whole assignment.</p>
    <fieldset className="grid gap-2" disabled={disabled || busy || !!task}>
      {Object.entries(fields).map(([key, label]) => <label key={key}>{label}
        <input value={form[key as keyof typeof fields]} onChange={e => setForm({ ...form, [key]: e.target.value })} />
      </label>)}
      <label>Task instructions<textarea maxLength={32000} value={form.prompt}
        onChange={e => setForm({ ...form, prompt: e.target.value })} /></label>
      <label>Maximum output tokens<input inputMode="numeric" value={form.limit}
        onChange={e => setForm({ ...form, limit: e.target.value })} /></label>
    </fieldset>
    {!taskResult && <button type="button" disabled={disabled || busy || !ready} onClick={() => send()}>
      {task ? "Retry same task" : "Delegate task"}</button>}
    {taskResult && <>
      <p>Activity {taskResult.id.slice(-12)} · Requested {taskResult.desired}</p>
      {taskResult.desired !== "stopped" && <button type="button" disabled={disabled || busy}
        onClick={() => send(taskResult.desired === "paused" ? "resume" : "pause")}>
        {taskResult.desired === "paused" ? "Resume assignment" : "Pause assignment"}</button>}
    </>}
    {failed && <p role="alert">{failed}</p>}
    {task && <button type="button" disabled={busy} onClick={() => {
      setTask(undefined); setTaskResult(undefined); setFailed(""); setForm({ ...form, prompt: "" });
    }}>Clear form without cancelling work</button>}
  </details>;
}
