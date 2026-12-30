import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { restoreLanguage } from "./i18n";
import { ApiError, SESSION_KEY, api, clearSession, loadSession, onSessionEnded, saveSession } from "./lib/api";
import { PROFILE_KEY, readLock, writeLock, type LockProfile } from "./lib/lock";
import { registerForPush } from "./lib/push";
import { forgetPreviousInstall, secureDelete } from "./lib/secure";
import { clearPhotos } from "./lib/drafts";
import type { SessionPayload, User } from "./types";

/** How long the app may sit in the background before it asks for the PIN or fingerprint again. */
const LOCK_AFTER_MS = 2 * 60 * 1000;
type Phase = "starting" | "offline" | "signedOut" | "signedIn";

interface Kuula {
  phase: Phase; user: User | null; unread: number; locked: boolean; lock: LockProfile | null; notice: string; pendingPhone: string;
  setPendingPhone: (phone: string) => void; setUnread: (count: number) => void; setUser: (user: User) => void; clearNotice: () => void;
  enter: (session: SessionPayload) => Promise<void>; unlock: () => void; setBiometric: (on: boolean) => Promise<void>;
  signOut: (notice?: string) => Promise<void>; retry: () => void; refresh: () => Promise<void>;
}
const Context = createContext<Kuula | null>(null);
export function useKuula(): Kuula {
  const value = useContext(Context);
  if (!value) throw new Error("useKuula must be used inside <KuulaProvider>");
  return value;
}
const STAFF = "This app is for customers. Staff sign in on the Kuula website.";
const isStaff = (role: string) => role !== "user" && role !== "customer";

export function KuulaProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("starting");
  const [user, setUserState] = useState<User | null>(null);
  const [unread, setUnread] = useState(0);
  const [locked, setLocked] = useState(false);
  const [lock, setLock] = useState<LockProfile | null>(null);
  const [notice, setNotice] = useState("");
  const [pendingPhone, setPendingPhone] = useState("");
  const lockRef = useRef(lock); lockRef.current = lock;
  const phaseRef = useRef(phase); phaseRef.current = phase;

  const show = useCallback(async (session: Pick<SessionPayload, "user" | "unreadNotifications">) => {
    const { user } = session;
    const previous = lockRef.current;
    const profile: LockProfile = {
      userId: user.id, phone: user.phone, firstName: user.fullName.trim().split(/\s+/)[0] ?? "",
      biometric: previous?.userId === user.id ? previous.biometric : false, hasPin: user.hasPin !== false,
    };
    setLock(profile); setUserState(user); setUnread(session.unreadNotifications ?? 0); setPhase("signedIn");
    await writeLock(profile).catch(() => undefined);
    void registerForPush(false);
  }, []);
  const signOut = useCallback(async (message = "") => {
    api.signOut();
    clearPhotos();
    setNotice(message); setPhase("signedOut"); setLocked(false); setLock(null); setUserState(null); setUnread(0);
    await Promise.all([clearSession(), secureDelete(PROFILE_KEY)]);
  }, []);
  const refresh = useCallback(async () => {
    const session = await api.me();
    setUserState(session.user); setUnread(session.unreadNotifications ?? 0);
  }, []);
  const enter = useCallback(async (session: SessionPayload) => {
    if (isStaff(session.role)) throw new ApiError(STAFF, 403);
    await saveSession(session);
    await show(session);
    setLocked(false); setNotice("");
  }, [show]);
  const start = useCallback(async () => {
    setPhase("starting");
    await forgetPreviousInstall([SESSION_KEY, PROFILE_KEY]);
    await restoreLanguage();
    if (!await loadSession()) { setPhase("signedOut"); return; }
    const saved = await readLock();
    lockRef.current = saved; setLock(saved);
    if (saved) setLocked(true);
    try {
      const session = await api.me();
      if (isStaff(session.role)) await signOut(STAFF); else await show(session);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) await signOut("You were signed out. Sign in again to continue.");
      else setPhase("offline");
    }
  }, [show, signOut]);

  useEffect(() => { void start(); }, [start]);
  useEffect(() => { onSessionEnded(() => { void signOut("You were signed out. Sign in again to continue."); }); }, [signOut]);
  useEffect(() => {
    let leftAt = 0;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") leftAt = Date.now();
      if (next !== "active" || !leftAt) return;
      if (lockRef.current && phaseRef.current === "signedIn") {
        if (Date.now() - leftAt > LOCK_AFTER_MS) setLocked(true);
        void refresh().catch(() => undefined);
      }
      leftAt = 0;
    });
    return () => subscription.remove();
  }, [refresh]);

  const value = useMemo<Kuula>(() => ({
    phase, user, unread, locked, lock, notice, pendingPhone, setPendingPhone, setUnread, setUser: setUserState, clearNotice: () => setNotice(""),
    enter, unlock: () => setLocked(false), signOut, retry: () => { void start(); }, refresh,
    setBiometric: async (on) => { if (!lock) return; const next = { ...lock, biometric: on }; await writeLock(next); setLock(next); },
  }), [phase, user, unread, locked, lock, notice, pendingPhone, enter, signOut, start, refresh]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
