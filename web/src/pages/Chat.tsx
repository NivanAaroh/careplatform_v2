import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, useData, dateTime } from "../api.ts";
import { Load, Empty } from "../ui.tsx";

export interface Message { id: number; role: "user" | "assistant"; content: string; created_at: string }

/** Shared transcript and composer, used for patient chat, clinician review and agent testing. */
export function Chat({ path, canSend, blocked, select, onSent }: {
  path: string; canSend: boolean; blocked?: string; select?: (data: any) => Message[]; onSent?: () => void;
}) {
  const history = useData(path);
  const [text, setText] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  // Braces matter: newer browsers return a promise here, and an effect must not return one.
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [history.data, pending]);
  async function send(e: FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message) return;
    setPending(message); setText(""); setError("");
    try { await api(path, "POST", { message }); history.reload(); onSent?.(); }
    catch (err) { setError((err as Error).message); setText(message); setPending(""); }
  }
  return (
    <Load of={history}>{(data: any) => {
      const messages: Message[] = select ? select(data) : data;
      const waiting = pending && messages.at(-2)?.content !== pending;
      return (
        <>
          <div className="chat" aria-live="polite">
            {!messages.length && !waiting && <Empty>No messages yet.</Empty>}
            {messages.map((m) => <div key={m.id} className={`msg ${m.role}`} title={dateTime(m.created_at)}>{m.content}</div>)}
            {waiting && <><div className="msg user">{pending}</div><div className="msg assistant">Writing…</div></>}
            <div ref={end} />
          </div>
          {error && <div className="error" role="alert">{error}</div>}
          {blocked && <div className="note">{blocked}</div>}
          {canSend && !blocked && (
            <form className="composer" onSubmit={send}>
              <input aria-label="Message" placeholder="Type a message" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
              <button disabled={Boolean(waiting)}>Send</button>
            </form>
          )}
        </>
      );
    }}</Load>
  );
}
