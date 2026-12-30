import { Bell, BellOff, Camera, FileText, Fingerprint, Globe, HelpCircle, Info, KeyRound, LogOut, Mail, MessageCircle, Send, ShieldAlert, ShieldCheck, Trash2, UserRound } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { FlatList, Image, KeyboardAvoidingView, Linking, Platform, Pressable, Switch, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { newPinProblem } from "../../../src/app/lib/pin";
import { APP_VERSION, COMPLAINTS_EMAIL, PRIVACY_EMAIL, SUPPORT_EMAIL, TERM_OPTIONS } from "../config";
import { LANGUAGES, dateTime, language, setLanguage, tr, useLanguage } from "../i18n";
import legal from "../legal.json";
import { api, messageOf } from "../lib/api";
import { askBiometric, biometricName } from "../lib/lock";
import { useLoad } from "../lib/load";
import { pickPhoto } from "../lib/photos";
import { pushState, registerForPush, type PushState } from "../lib/push";
import { useNav } from "../nav";
import { useKuula } from "../state";
import { C } from "../theme";
import type { Preferences } from "../types";
import { Banner, Button, Card, Checkbox, Empty, ErrorBox, Field, Loading, Logo, MenuRow, PinField, Row, Screen, Section, T, s } from "../ui";
import { openWeb } from "./auth";
import { BirthDate } from "./kyc";

const menu = { gap: 0, paddingVertical: 4 } as const;

function Avatar({ size, photo }: { size: number; photo?: string | null }) {
  const { user } = useKuula();
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.light, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
    {photo ? <Image source={{ uri: photo }} style={{ width: size, height: size }} /> : <T raw k="heading" color={C.navy} style={{ fontSize: size * 0.34, lineHeight: size * 0.45 }}>{user?.initials ?? ""}</T>}</View>;
}

export function More() {
  const nav = useNav();
  const { user, signOut } = useKuula();
  const code = useLanguage();
  const [leaving, setLeaving] = useState(false);
  const { data: photo } = useLoad(api.profilePhoto);
  return <Screen>
    <Card onPress={() => nav.navigate("PersonalInfo")} style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <Avatar size={62} photo={photo} /><View style={s.fill}><T k="heading" raw>{user?.fullName ?? ""}</T><T k="small" raw>{user?.phone ?? ""}</T><T k="small" color={user?.verified ? C.success : C.warn}>{user?.verified ? "Identity verified" : "Identity not verified yet"}</T></View>
    </Card>
    <Section title="Account"><Card style={menu}>
      <MenuRow icon={UserRound} title="Personal Information" onPress={() => nav.navigate("PersonalInfo")} />
      <MenuRow icon={ShieldCheck} title="Identity Verification" onPress={() => nav.navigate("Kyc")} />
      <MenuRow icon={KeyRound} title="PIN and security" onPress={() => nav.navigate("Security")} />
      <MenuRow icon={Bell} title="Notification Settings" onPress={() => nav.navigate("NotificationSettings")} />
      <MenuRow icon={Globe} title="App Language" detail={LANGUAGES.find((l) => l.code === code)?.native} rawDetail onPress={() => nav.navigate("Language")} last />
    </Card></Section>
    <Section title="Help"><Card style={menu}>
      <MenuRow icon={MessageCircle} title="Chat with Kuula" onPress={() => nav.navigate("Chat")} />
      <MenuRow icon={HelpCircle} title="Help and contacts" onPress={() => nav.navigate("Help")} />
      <MenuRow icon={Info} title="About Kuula" detail="Pricing, terms and privacy" onPress={() => nav.navigate("About")} last />
    </Card></Section>
    <Card style={menu}>{leaving
      ? <View style={{ gap: 10, paddingVertical: 12 }}><T k="strong">Sign out of Kuula on this phone?</T><Button title="Sign out" kind="danger" onPress={() => { void signOut(); }} /><Button title="Cancel" kind="plain" onPress={() => setLeaving(false)} /></View>
      : <MenuRow icon={LogOut} title="Sign out" danger last onPress={() => setLeaving(true)} />}</Card>
    <T k="small" center values={{ version: APP_VERSION }}>{"Version {{version}}"}</T>
  </Screen>;
}

export function PersonalInfo() {
  const { user, setUser } = useKuula();
  const [form, setForm] = useState({ fullName: user?.fullName ?? "", dateOfBirth: user?.dateOfBirth?.slice(0, 10) ?? "", district: user?.district ?? "", occupation: user?.occupation ?? "", physicalAddress: user?.physicalAddress ?? "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const { data: photo, setData: setPhoto } = useLoad(api.profilePhoto);
  const run = async (name: string, work: () => Promise<string>, fallback: string) => {
    setBusy(name); setError(""); setSaved("");
    try { setSaved(await work()); } catch (e) { setError(messageOf(e, fallback)); } finally { setBusy(""); }
  };
  const change = (key: keyof typeof form) => (value: string) => { setSaved(""); setForm((now) => ({ ...now, [key]: value })); };
  const choose = (from: "camera" | "library") => { void run("photo", async () => {
    const next = await pickPhoto(from, { front: true, maxEdge: 1000 });
    if (!next) return "";
    await api.saveProfilePhoto(next.dataUrl); setPhoto(next.dataUrl); return "Your photo was saved.";
  }, "Could not save your photo. Try again."); };
  return <Screen footer={<><ErrorBox>{error}</ErrorBox>{saved ? <T center color={C.success} k="strong">{saved}</T> : null}
    <Button title={busy === "save" ? "Saving…" : "Save Changes"} busy={busy === "save"} disabled={!!busy} onPress={() => { void run("save", async () => { setUser((await api.updateProfile(form)).user); return "Your changes were saved."; }, "Could not save your profile. Try again."); }} /></>}>
    <Card style={{ alignItems: "center" }}><Avatar size={96} photo={photo} />
      <View style={{ flexDirection: "row", gap: 10 }}><Button title="Take photo" icon={Camera} kind="secondary" busy={busy === "photo"} disabled={!!busy} onPress={() => choose("camera")} style={{ flex: 1, minHeight: 46, paddingHorizontal: 8 }} /><Button title="Choose photo" kind="secondary" disabled={!!busy} onPress={() => choose("library")} style={{ flex: 1, minHeight: 46, paddingHorizontal: 8 }} /></View>
      {photo ? <Button title="Remove photo" kind="plain" disabled={!!busy} onPress={() => { void run("photo", async () => { await api.deleteProfilePhoto(); setPhoto(null); return "Your photo was removed."; }, "Could not remove your photo. Try again."); }} /> : null}
    </Card>
    <Banner>Phone and NIN changes require identity re-verification. A verified legal name is also locked.</Banner>
    <Field label="Phone Number" value={user?.phone ?? ""} editable={false} />
    <Field label="National ID (NIN)" value={user?.nationalId ?? ""} editable={false} />
    <Field label="Full name" value={form.fullName} onChange={change("fullName")} editable={!user?.verified} autoCapitalize="words" maxLength={120} />
    <BirthDate value={form.dateOfBirth} onChange={change("dateOfBirth")} />
    <Field label="District" value={form.district} onChange={change("district")} maxLength={80} />
    <Field label="Occupation" value={form.occupation} onChange={change("occupation")} maxLength={120} />
    <Field label="Physical Address" value={form.physicalAddress} onChange={change("physicalAddress")} maxLength={200} />
  </Screen>;
}

export function Security() {
  const nav = useNav();
  const { lock, setBiometric, signOut, user } = useKuula();
  const [method, setMethod] = useState<string | null>(null);
  const [form, setForm] = useState({ current: "", next: "", again: "" });
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const hasPin = user?.hasPin !== false;
  useEffect(() => { void biometricName().then(setMethod); }, []);
  const run = async (work: () => Promise<void>, fallback: string) => { setBusy(true); setError(""); setSaved(""); try { await work(); } catch (e) { setError(messageOf(e, fallback)); } finally { setBusy(false); } };
  const save = () => {
    if (!form.current) return setError(hasPin ? "Enter your current PIN." : "Enter your password.");
    const problem = newPinProblem(form.next);
    if (problem) return setError(problem);
    if (form.next !== form.again) return setError("The two new PINs do not match.");
    void run(async () => { await api.setPin(form.current, form.next); setForm({ current: "", next: "", again: "" }); setOpen(false); setSaved("Your new PIN is set."); }, "Could not change your PIN. Try again.");
  };
  return <Screen>
    <ErrorBox>{error}</ErrorBox>{saved ? <Banner tone="success">{saved}</Banner> : null}
    <Card style={menu}>
      <MenuRow icon={Fingerprint} title="Fingerprint or face unlock" detail={method ? "Open Kuula without typing your PIN. Your phone does the check; Kuula never receives it." : "Set up a fingerprint or face in your phone settings first."} last
        right={<Switch accessibilityLabel={tr("Fingerprint or face unlock")} value={!!lock?.biometric} disabled={!method} trackColor={{ true: C.blue, false: "#C3D0DC" }} onValueChange={(on) => { void (async () => { if (!on || await askBiometric()) await setBiometric(on); })(); }} />} />
    </Card>
    <T k="small">Kuula locks when you have been away for two minutes.</T>
    <Card style={menu}>
      <MenuRow icon={KeyRound} title={hasPin ? "Change PIN" : "Create a PIN"} detail="4 digits" onPress={() => { setOpen(!open); setError(""); }} last={!open} />
      {open && <View style={{ gap: 14, paddingVertical: 14 }}>
        {hasPin ? <PinField label="Current PIN" value={form.current} onChange={(current) => setForm({ ...form, current })} /> : <Field label="Password" secret value={form.current} onChange={(current) => setForm({ ...form, current })} />}
        <PinField label="New 4-digit PIN" value={form.next} onChange={(next) => setForm({ ...form, next })} hint="Don't reuse your Mobile Money PIN." />
        <PinField label="Type the new PIN again" value={form.again} onChange={(again) => setForm({ ...form, again })} />
        <Button title={busy ? "Saving…" : "Save new PIN"} busy={busy} onPress={save} /></View>}
    </Card>
    <Card style={menu}><MenuRow icon={LogOut} title="Sign out of all devices" detail="Use this if you lost a phone or shared your PIN" onPress={() => setLeaving(!leaving)} last={!leaving} />
      {leaving && <View style={{ paddingVertical: 12 }}><Button kind="danger" busy={busy} title="Sign out everywhere" onPress={() => { void run(async () => { await api.signOutAll(); await signOut(); }, "Could not sign out your other devices. Try again."); }} /></View>}</Card>
    <Card style={menu}><MenuRow icon={FileText} title="Privacy Notice" onPress={() => nav.navigate("Privacy")} /><MenuRow icon={Trash2} title="Delete Account" danger onPress={() => nav.navigate("DeleteAccount")} last /></Card>
  </Screen>;
}

const PREFERENCES: Array<{ key: keyof Preferences; title: string; detail: string }> = [
  { key: "repaymentReminders", title: "Repayment reminders", detail: "Before an upcoming repayment due date" }, { key: "overdueAlerts", title: "Overdue alerts", detail: "Daily while a repayment remains overdue" },
];
export function NotificationSettings() {
  const { data, setData, error, loading, refresh } = useLoad(api.preferences, { fallback: "Could not load notification settings" });
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<PushState>("unavailable");
  useEffect(() => { void pushState().then(setPush); }, []);
  const toggle = async (key: keyof Preferences, value: boolean) => {
    if (!data) return;
    setBusy(true); setFailed(""); setData({ ...data, [key]: value });
    try { setData(await api.savePreferences({ [key]: value })); } catch (e) { setData(data); setFailed(messageOf(e, "Could not save notification settings")); } finally { setBusy(false); }
  };
  return <Screen>
    <ErrorBox onRetry={!failed && error ? refresh : undefined}>{failed || error}</ErrorBox>
    {push !== "unavailable" && <Card><View style={[s.row, { gap: 12 }]}><View style={[s.icon, { backgroundColor: C.light }]}>{push === "on" ? <Bell size={20} color={C.blue} /> : <BellOff size={20} color={C.blue} />}</View>
      <View style={s.fill}><T k="strong">{push === "on" ? "Phone alerts are on" : "Phone alerts are off"}</T><T k="small">Get an alert on this phone when your loan, payout or repayment changes. Amounts are never shown on the lock screen.</T></View></View>
      {push === "off" && <Button title="Turn on phone alerts" onPress={() => { void registerForPush(true).then(setPush); }} />}
      {push === "blocked" && <Button title="Open phone settings" kind="secondary" onPress={() => { void Linking.openSettings(); }} />}</Card>}
    {loading ? <Loading /> : data && <Section title="Reminder preferences"><Card style={menu}>{PREFERENCES.map(({ key, title, detail }, i) => <MenuRow key={key} title={title} detail={detail} last={i === 1}
      right={<Switch accessibilityLabel={tr(title)} value={data[key]} disabled={busy} trackColor={{ true: C.blue, false: "#C3D0DC" }} onValueChange={(value) => { void toggle(key, value); }} />} />)}</Card></Section>}
    <Banner title="Important financial and security notices stay on">Credit decisions, disbursement/settlement updates, identity, password and fraud-protection notices are mandatory service messages and cannot be disabled.</Banner>
  </Screen>;
}

export function Notifications() {
  const { setUnread } = useKuula();
  const { data, setData, error, loading, refresh, refreshing } = useLoad(async () => { const list = await api.notices(); setUnread(list.filter((n) => !n.isRead).length); return list; }, { fallback: "Could not load notifications." });
  const unread = data?.filter((n) => !n.isRead).length ?? 0;
  const read = (id?: string) => {
    const next = (data ?? []).map((n) => (!id || n.id === id ? { ...n, isRead: true } : n));
    setData(next); setUnread(next.filter((n) => !n.isRead).length);
    void (id ? api.markRead(id) : api.markAllRead()).catch(refresh);
  };
  return <Screen onRefresh={refresh} refreshing={refreshing}>
    <ErrorBox onRetry={refresh}>{error}</ErrorBox>{loading && <Loading title="Loading notifications…" />}
    {unread > 0 && <Button title="Mark all as read" kind="secondary" onPress={() => read()} />}
    {data?.map((n) => <Card key={n.id} onPress={n.isRead ? undefined : () => read(n.id)} style={{ gap: 5, borderLeftWidth: n.isRead ? 0 : 4, borderLeftColor: C.gold }}>
      <T k="strong">{n.title}</T><T style={{ fontSize: 14.5 }}>{n.body}</T><T k="small" raw>{dateTime(n.createdAt)}</T></Card>)}
    {data && !data.length && <Empty icon={Bell} title="No notifications yet" detail="Loan updates and account alerts will appear here." />}
  </Screen>;
}

const FAQ = [
  { q: "How do I apply for a loan?", a: "Verify your identity, then open My loans and tap Apply for a loan. Your answers save as you go." },
  { q: "How long does approval take?", a: "Every application is reviewed by Kuula staff, so timing varies. Open your loan under My loans to follow each step. We notify you when a decision is made." },
  { q: "What will my loan cost?", a: "Kuula charges simple interest of up to 33.6% a year. Your loan offer lists the interest, every fee, the amount you receive and the total to repay before you accept." },
  { q: "How do I repay my loan?", a: "Pay with MTN MoMo or Airtel Money from your verified phone number. Open your loan and tap Make Repayment." },
  { q: "Can I repay early?", a: "Yes. There is no early repayment penalty. You can pay any amount up to your outstanding balance." },
];
const mail = (address: string, subject: string) => { void Linking.openURL(`mailto:${address}?subject=${encodeURIComponent(subject)}`).catch(() => undefined); };
export function Help() {
  const nav = useNav();
  const [open, setOpen] = useState<number | null>(null);
  return <Screen>
    <Banner tone="warn">For your security, never send your PIN, SMS codes, password or Mobile Money PIN to anyone, including Kuula.</Banner>
    <Card style={menu}>
      <MenuRow icon={MessageCircle} title="Chat with Kuula" detail="Send a message inside the app" onPress={() => nav.navigate("Chat")} />
      <MenuRow icon={Mail} title="Customer support" detail={SUPPORT_EMAIL} rawDetail onPress={() => mail(SUPPORT_EMAIL, "Kuula customer support request")} />
      <MenuRow icon={ShieldAlert} title="Complaints" detail={COMPLAINTS_EMAIL} rawDetail onPress={() => mail(COMPLAINTS_EMAIL, "Formal complaint to Kuula")} />
      <MenuRow icon={FileText} title="Privacy & data requests" detail={PRIVACY_EMAIL} rawDetail onPress={() => mail(PRIVACY_EMAIL, "Kuula privacy request")} last />
    </Card>
    <Section title="Common questions"><Card style={menu}>{FAQ.map(({ q, a }, i) => <Pressable key={q} accessibilityRole="button" accessibilityState={{ expanded: open === i }} onPress={() => setOpen(open === i ? null : i)} style={{ paddingVertical: 14, gap: 8, borderBottomWidth: i === FAQ.length - 1 ? 0 : 0.5, borderBottomColor: C.line }}>
      <T k="strong">{q}</T>{open === i && <T color={C.muted}>{a}</T>}</Pressable>)}</Card></Section>
  </Screen>;
}

export function Chat() {
  const { user } = useKuula();
  const insets = useSafeAreaInsets();
  const { data, error, loading, reload } = useLoad(api.chat, { poll: 5000, fallback: "Could not refresh support messages" });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const sending = useRef(false);
  const send = async () => {
    const content = text.trim();
    if (!content || sending.current) return;
    sending.current = true; setBusy(true); setFailed("");
    try { await api.sendChat(content); setText(""); await reload(); } catch (e) { setFailed(messageOf(e, "Your message was not sent. Please try again.")); } finally { sending.current = false; setBusy(false); }
  };
  const thread = (data ?? []).filter((m) => m.senderId === user?.id || m.receiverId === user?.id);
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 96 : 0}>
    {failed || error ? <View style={{ padding: 12 }}><ErrorBox>{failed || error}</ErrorBox></View> : null}
    {loading ? <View style={{ flex: 1 }}><Loading /></View> : !thread.length ? <View style={{ flex: 1 }}><Empty icon={MessageCircle} title="Message the Kuula team" detail="No messages yet. Send Kuula Support a message and your conversation will appear here." /></View>
      : <FlatList inverted data={[...thread].reverse()} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: 16, gap: 10 }} renderItem={({ item: m }) => { const mine = m.senderId === user?.id; return <View style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "84%", backgroundColor: mine ? C.blue : "#fff", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, gap: 3 }}>
        <T raw color={mine ? "#fff" : C.ink}>{m.content}</T><T raw k="small" color={mine ? "#D8E8F7" : C.muted} style={{ fontSize: 11.5 }}>{dateTime(m.createdAt)}</T></View>; }} />}
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10, padding: 12, paddingBottom: Math.max(insets.bottom, 12), backgroundColor: "#fff" }}>
      <TextInput value={text} onChangeText={setText} multiline maxLength={2000} placeholder={tr("Type a message...")} placeholderTextColor="#6B7C8E" accessibilityLabel={tr("Type a message...")} style={{ flex: 1, minHeight: 46, maxHeight: 130, borderRadius: 23, borderWidth: 1.5, borderColor: "#B4C5D6", paddingHorizontal: 16, paddingVertical: 11, fontSize: 16, color: C.ink }} />
      <Pressable onPress={() => { void send(); }} disabled={!text.trim() || busy} accessibilityRole="button" accessibilityLabel={tr("Send message")} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: text.trim() && !busy ? C.blue : "#7D93A9", alignItems: "center", justifyContent: "center" }}><Send size={20} color="#fff" /></Pressable>
    </View>
  </KeyboardAvoidingView>;
}

export function About() {
  const nav = useNav();
  const { data } = useLoad(api.compliance);
  return <Screen>
    <View style={{ alignItems: "center", gap: 10, paddingVertical: 20 }}><Logo size={46} /><T color={C.muted} center values={{ version: APP_VERSION }}>{"Version {{version}}"}</T></View>
    <Card style={{ gap: 0, paddingVertical: 6 }}><Row label="Lender" value="Kuula Microfinance Limited" /><Row label="Maximum interest rate" value={`${data?.maxAprPercent ?? 33.6}%`} /><Row label="Interest type" value="Simple, never compounded" translate /><Row label="Loan term" last value={tr("{{min}} to {{max}} days", { min: TERM_OPTIONS[0], max: TERM_OPTIONS[TERM_OPTIONS.length - 1] })} /></Card>
    <Banner>Fees may apply as well as interest. Your loan offer shows every charge and the full cost before you accept.</Banner>
    <Card style={menu}><MenuRow icon={FileText} title="Terms of Service" onPress={() => nav.navigate("Terms")} /><MenuRow icon={ShieldCheck} title="Privacy Notice" onPress={() => nav.navigate("Privacy")} /><MenuRow icon={Globe} title="www.kuulapp.com" onPress={() => openWeb("https://www.kuulapp.com")} last /></Card>
    <T k="small" center raw>{`© ${new Date().getFullYear()} Kuula Microfinance Limited\nKampala, Uganda`}</T>
  </Screen>;
}

function Legal({ page }: { page: "privacy" | "terms" }) {
  return <Screen>{language() !== "en" && <Banner>This page is in English. Ask Kuula support if you need help understanding it.</Banner>}
    <Card style={{ gap: 10 }}>{legal[page].map(([kind, text], i) => (kind === "li" ? <View key={i} style={{ flexDirection: "row", gap: 9, paddingLeft: 4 }}><T raw>•</T><T raw style={s.fill}>{text}</T></View>
      : <T key={i} raw k={kind === "h1" ? "title" : kind === "h2" ? "heading" : "body"} style={kind === "h2" ? { marginTop: 10 } : undefined}>{text}</T>))}</Card></Screen>;
}
export const Terms = () => <Legal page="terms" />;
export const Privacy = () => <Legal page="privacy" />;

export function Language() {
  const nav = useNav();
  const code = useLanguage();
  return <Screen><T color={C.muted}>Choose the language for the app.</T><Card style={menu}>{LANGUAGES.map((l, i) => <MenuRow key={l.code} icon={Globe} title={l.native} detail={l.label} rawDetail last={i === LANGUAGES.length - 1}
    onPress={() => { void setLanguage(l.code).then(nav.goBack); }} right={<View accessibilityLabel={l.code === code ? "✓" : undefined} style={{ width: 24, height: 24, borderRadius: 12, borderWidth: l.code === code ? 8 : 2, borderColor: l.code === code ? C.blue : "#A9B8C7" }} />} />)}</Card>
    <T k="small">Loan agreements and legal pages are in English.</T></Screen>;
}

export function DeleteAccount() {
  const nav = useNav();
  const { signOut } = useKuula();
  const [agreed, setAgreed] = useState(false);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    setBusy(true); setError("");
    try { await api.deleteAccount(); await signOut("Your Kuula account has been deleted."); } catch (e) { setError(messageOf(e, "Deletion failed. Try again or contact support.")); setBusy(false); }
  };
  return <Screen footer={<><ErrorBox>{error}</ErrorBox><Button title={busy ? "Deleting…" : "Permanently Delete Account"} kind="danger" icon={Trash2} busy={busy} disabled={!agreed || word.trim().toUpperCase() !== "DELETE"} onPress={() => { void remove(); }} /><Button title="Keep My Account" kind="secondary" disabled={busy} onPress={nav.goBack} /></>}>
    <Banner tone="danger" title="This is permanent">Deleting your account erases your profile details, photo, saved drafts and notification history. This cannot be undone.</Banner>
    <Card><T k="strong">Before you go</T><T k="small">Any active loan must be fully repaid before deletion can complete.</T><T k="small">Some records are kept where Ugandan financial regulations require it (UMRA/AML retention periods).</T></Card>
    <Checkbox checked={agreed} onChange={setAgreed}>I understand my account and personal data will be permanently deleted and I will lose access to my credit history with Kuula.</Checkbox>
    <Field label="Type DELETE to confirm" value={word} onChange={setWord} autoCapitalize="characters" autoComplete="off" placeholder="DELETE" rawPlaceholder />
  </Screen>;
}
