import React, { useCallback, useEffect, useState } from "react";

const BACKEND_URL = "http://localhost:5001";
const NEXT = {
  draft: [["submit", "Send for approval"]],
  in_review: [["approve", "Approve (owner)"], ["reject", "Reject (owner)"]],
  approved: [["schedule", "Schedule"]],
  rejected: [["submit", "Resubmit"]],
  scheduled: [["unschedule", "Unschedule"]],
};

// Done-for-you workflow for Nepal SMB clients: operator drafts, owner
// approves/rejects, only approved drafts can be scheduled. No publishing
// happens here and no external API/key is needed.
export default function ContentCalendar() {
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({});
  const [error, setError] = useState("");
  const [form, setForm] = useState({ clientName: "", title: "", caption: "", channel: "facebook", language: "mixed", scheduledFor: "" });

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/content`);
      const data = await res.json();
      if (!data.success) throw new Error("Could not load content");
      setItems(data.items); setSummary(data.summary); setError("");
    } catch { setError("Backend not reachable on localhost:5001 — start it with: npm run dev:server"); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const call = async (url, body, method = "POST") => {
    const res = await fetch(`${BACKEND_URL}${url}`, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.success) { setError((data.errors || [data.error]).join("; ")); return false; }
    setError(""); await load(); return true;
  };

  const create = async (e) => {
    e.preventDefault();
    if (await call("/api/content", { ...form, scheduledFor: form.scheduledFor || null, actor: "operator" })) {
      setForm({ ...form, title: "", caption: "" });
    }
  };
  const seed = () => form.clientName
    ? call("/api/content/seed-plan", { clientName: form.clientName, businessType: "shop", channel: form.channel })
    : setError("Enter the client/shop name first, then seed a 7-day plan.");
  const act = (item, action) => call(`/api/content/${item.id}/transition`, {
    action,
    actor: action === "approve" || action === "reject" ? "owner" : "operator",
    note: action === "reject" ? window.prompt("What should the operator fix?") || "" : "",
    scheduledFor: item.scheduledFor || undefined,
  });

  const input = "bg-neutral-950 rounded-lg px-3 py-2 text-xs w-full text-neutral-200";
  return (
    <div className="flex-1 bg-neutral-950 p-8 overflow-y-auto font-sans space-y-6 text-neutral-200">
      <div>
        <h3 className="text-sm font-extrabold text-white">Content Calendar & Approvals</h3>
        <p className="text-xs text-neutral-400">Draft → owner approval → schedule. Nothing publishes without approval.</p>
        <p className="text-[11px] text-purple-300 mt-2">
          {Object.entries(summary).map(([k, v]) => `${k}: ${v}`).join(" · ")}
        </p>
        {error && <p className="text-xs text-red-400 mt-2">{error}</p>}
      </div>
      <form onSubmit={create} className="bg-neutral-900 p-5 rounded-2xl grid grid-cols-1 md:grid-cols-3 gap-3">
        <input className={input} placeholder="Client / shop name *" value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} required />
        <input className={input} placeholder="Post title *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
        <input className={input} type="datetime-local" value={form.scheduledFor} onChange={(e) => setForm({ ...form, scheduledFor: e.target.value })} />
        <textarea className={`${input} md:col-span-2`} placeholder="Caption (English / Nepali / mixed) *" value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} required />
        <div className="flex gap-2">
          <select className={input} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
            <option value="facebook">Facebook</option><option value="instagram">Instagram</option><option value="tiktok">TikTok</option>
          </select>
          <button className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-bold">Add draft</button>
          <button type="button" onClick={seed} className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-white rounded-lg text-xs font-bold">Seed 7-day plan</button>
        </div>
      </form>
      <div className="space-y-3">
        {items.length === 0 && <p className="text-xs text-neutral-500">No drafts yet — add one or seed a 7-day plan for a client.</p>}
        {items.map((item) => (
          <div key={item.id} className="bg-neutral-900 p-4 rounded-2xl flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex-1">
              <p className="text-xs font-bold text-white">{item.title} <span className="text-purple-300">[{item.status}]</span></p>
              <p className="text-[11px] text-neutral-400">{item.clientName} · {item.channel} · {item.language}{item.scheduledFor ? ` · ${item.scheduledFor}` : ""}</p>
              <p className="text-xs text-neutral-300 mt-1">{item.caption}</p>
            </div>
            <div className="flex gap-2">
              {(NEXT[item.status] || []).map(([action, label]) => (
                <button key={action} onClick={() => act(item, action)} className="px-3 py-1.5 bg-neutral-800 hover:bg-purple-600 text-white rounded-lg text-[11px] font-bold">{label}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
