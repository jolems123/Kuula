import { useReturnNavigation } from "../../lib/return-navigation";
import { UiText, uiText } from "../../../i18n/ui-text";
import { useState, useEffect, useRef, useCallback } from "react";
import { ArrowLeft, Send } from "lucide-react";
import { useAppContext, type Message } from "../../context/AppContext";
import { api } from "../../api/client";

interface Props { onNavigate: (s: string) => void; }

export function UserSupportChatScreen({ onNavigate }: Props) {
  const goBack = useReturnNavigation("help-support");
  const { state } = useAppContext();
  const userId = state.user?.id ?? "";
  const token = state.session.token;
  const [inputText, setInputText] = useState("");
  const [serverMsgs, setServerMsgs] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const { messages } = await api.getMessages(token);
      setServerMsgs(messages);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh support messages");
    }
  }, [token]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const source = serverMsgs;
  // The server already ownership-scopes customer message reads. Do not filter
  // against a hardcoded admin ID because production staff IDs are UUIDs.
  const thread = source.filter((m) => m.senderId === userId || m.receiverId === userId);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread.length]);

  const handleSend = async () => {
    const text = inputText.trim();
    if (!text || !userId || sending) return;
    if (text.length > 2000) {
      setError("Messages must be 2,000 characters or fewer.");
      return;
    }

    setInputText("");
    setError("");
    if (token) {
      const optimistic: Message = {
        id: `tmp-${Date.now()}`,
        senderId: userId,
        receiverId: "support-pending",
        content: text,
        createdAt: new Date().toISOString(),
        isRead: false,
      };
      setServerMsgs((prev) => [...prev, optimistic]);
      setSending(true);
      try {
        await api.postMessage(token, text);
        await refresh();
      } catch (err) {
        setServerMsgs((prev) => prev.filter((m) => m.id !== optimistic.id));
        setInputText(text);
        setError(err instanceof Error ? err.message : "Your message was not sent. Please try again.");
      } finally {
        setSending(false);
      }
      return;
    }
  };

  const fmt = (iso: string) =>
    new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#F8FAFC" }}>
      <div style={{ background: "#1768B5", padding: "16px 16px 14px", display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
        <button aria-label={uiText("Back")} onClick={goBack} style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(255,255,255,0.16)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
          <ArrowLeft size={18} color="white" />
        </button>
        <div style={{ flex: 1 }}>
          <p style={{ fontSize: 16, fontWeight: 700, color: "white", margin: 0 }}><UiText text={"Kuula Support"} /></p>
          <p style={{ fontSize: 11, color: "rgba(255,255,255,0.92)", margin: "2px 0 0" }}><UiText text={"Secure support messaging"} /></p>
        </div>
      </div>

      {error && (
        <div role="alert" style={{ margin: "10px 16px 0", padding: "10px 12px", borderRadius: 10, background: "#FEF2F2", color: "#991B1B", fontSize: 12 }}>
          <UiText text={error} />
        </div>
      )}

      <div style={{ flex: 1, overflowY: "auto", padding: "16px 16px 8px", display: "flex", flexDirection: "column", gap: 10 }}>
        {thread.length === 0 && (
          <div style={{ textAlign: "center", color: "#56657A", fontSize: 13, marginTop: 40 }}><UiText text={" No messages yet. Send Kuula Support a message and your conversation will appear here. "} /></div>
        )}
        {thread.map((m) => {
          const isMine = m.senderId === userId;
          return (
            <div key={m.id} style={{ display: "flex", justifyContent: isMine ? "flex-end" : "flex-start" }}>
              <div style={{ maxWidth: "75%", display: "flex", flexDirection: "column", alignItems: isMine ? "flex-end" : "flex-start", gap: 3 }}>
                <div style={{
                  padding: "10px 14px",
                  borderRadius: isMine ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
                  background: isMine ? "#1768B5" : "white",
                  color: isMine ? "white" : "#1F2937",
                  fontSize: 13,
                  lineHeight: 1.5,
                  boxShadow: "0 1px 4px rgba(0,0,0,0.08)",
                }}>
                  {m.content}
                </div>
                <span style={{ fontSize: 10, color: "#56657A" }}>{fmt(m.createdAt)}</span>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div style={{ padding: "10px 16px 24px", background: "white", borderTop: "1px solid #E2E8F0", display: "flex", gap: 10, alignItems: "flex-end", flexShrink: 0 }}>
        <textarea
          aria-label={uiText("Message to Kuula Support")}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void handleSend(); } }}
          placeholder={uiText("Type a message...")}
          rows={1}
          maxLength={2000}
          style={{ flex: 1, borderRadius: 20, border: "1.5px solid #DCE5EE", padding: "10px 16px", fontSize: 13, resize: "none", outline: "none", fontFamily: "inherit", lineHeight: 1.4, maxHeight: 100, overflowY: "auto" }}
        />
        <button
          aria-label={uiText("Send support message")}
          disabled={!inputText.trim() || sending}
          onClick={() => { void handleSend(); }}
          style={{ width: 44, height: 44, borderRadius: 22, background: inputText.trim() && !sending ? "#1768B5" : "#D9E2DD", border: "none", cursor: inputText.trim() && !sending ? "pointer" : "default", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}
        >
          <Send size={18} color={inputText.trim() && !sending ? "white" : "#64748B"} />
        </button>
      </div>
    </div>
  );
}
