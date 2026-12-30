import { useState } from "react";
import { api, useData, useSession, dateTime } from "../api.ts";
import { Page, Load, Table, Action, Do, Tag, type Field } from "../ui.tsx";
import { options } from "./Patients.tsx";
import { Chat } from "./Chat.tsx";

export function Agents() {
  const { me } = useSession();
  const agents = useData<any[]>("/agents");
  const creator = me.permissions.includes("agents.create");
  const publisher = me.permissions.includes("agents.publish");
  const models = useData<any[]>(creator ? "/models" : null);
  const modules = useData<any[]>(creator ? "/modules" : null);
  const [testing, setTesting] = useState<number | null>(null);

  const fields = (a?: any): Field[] => [
    { name: "name", label: "Name", value: a?.name },
    { name: "description", label: "Description shown to patients", optional: true, value: a?.description },
    { name: "system_prompt", label: "System prompt", type: "textarea", value: a?.system_prompt, hint: "Safety rules against diagnosing and prescribing are always added first." },
    { name: "instructions", label: "Instructions", type: "textarea", optional: true, value: a?.instructions },
    { name: "model", label: "Model", type: "select", value: a && `${a.provider}/${a.model}`,
      options: (models.data ?? []).map((m) => ({ value: `${m.provider}/${m.model}`, label: `${m.model} (${m.provider}${m.configured ? "" : ", no API key"})` })) },
    { name: "module_id", label: "Limit to a care service", type: "select", optional: true, value: a?.module_id, options: options(modules.data) },
    { name: "share_care_context", label: "Send the patient's active services and care plans to the model", type: "checkbox", value: a?.share_care_context },
  ];
  const move = (a: any, status: string, label: string, confirm?: string) => (
    <Do key={status} label={label} confirm={confirm} after={agents.reload} done={`${a.name}: ${status}`}
      run={() => api(`/agents/${a.id}/status`, "POST", { status, acknowledge_untested: status === "published" && !a.configured })} />
  );

  return (
    <Page title="AI agents" sub="Draft, test, publish. Doctors can assign published agents to patients." action={creator && (
      <Action label="Create agent" done="Draft created" after={agents.reload} fields={fields()} run={(v) => api("/agents", "POST", v)} />)}>
      {models.data && !models.data.some((m) => m.configured) && (
        <div className="note">Live AI is not configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY on the server to test agents and let patients chat.</div>
      )}
      <div className="panel">
        <Load of={agents}>{(rows) => (
          <Table rows={rows} empty="No agents yet. Create a draft to begin." search={(a: any) => `${a.name} ${a.description}`}
            filter={{ label: "Status", options: ["draft", "testing", "published", "paused", "archived"], value: (a: any) => [a.status] }}
            columns={[
              { head: "Agent", cell: (a: any) => <><b>{a.name}</b><small>{a.description}</small></> },
              { head: "Model", cell: (a) => a.model },
              { head: "Care service", cell: (a) => a.module ?? "Any" },
              { head: "Patients", cell: (a) => a.assigned },
              { head: "Status", cell: (a) => <><Tag value={a.status} /><small>{a.tested_at ? `Tested ${dateTime(a.tested_at)}` : "Not tested"}</small></> },
              { head: "", cell: (a) => (
                <div className="actions">
                  {creator && !["published", "archived"].includes(a.status) && (
                    <Action label="Edit" quiet small title={`Edit ${a.name} (returns to draft)`} after={agents.reload} fields={fields(a)} run={(v) => api(`/agents/${a.id}`, "PUT", v)} />)}
                  {creator && a.status === "draft" && move(a, "testing", "Start testing")}
                  {creator && a.status === "testing" && <button className="small" onClick={() => setTesting(a.id)}>Test</button>}
                  {creator && ["testing", "paused"].includes(a.status) && move(a, "draft", "Back to draft")}
                  {publisher && ["testing", "paused"].includes(a.status) && move(a, "published", "Publish",
                    !a.configured && !a.tested_at ? "Live AI is not configured, so this agent has not been tested. Publish anyway?" : undefined)}
                  {publisher && a.status === "published" && move(a, "paused", "Pause")}
                  {publisher && a.status !== "archived" && move(a, "archived", "Archive", "Archive this agent? This cannot be undone.")}
                </div>) },
            ]} />
        )}</Load>
      </div>
      {testing && agents.data?.find((a) => a.id === testing)?.status === "testing" && (
        <div className="panel">
          <div className="head"><h2>Test {agents.data.find((a) => a.id === testing).name}</h2><button className="quiet small" onClick={() => setTesting(null)}>Close</button></div>
          <p><small>Use made-up details only. Test messages are sent to the AI provider.</small></p>
          <Chat path={`/agents/${testing}/test`} canSend onSent={agents.reload} />
        </div>
      )}
    </Page>
  );
}
