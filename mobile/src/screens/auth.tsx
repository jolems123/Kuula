import { ArrowLeft, ArrowRight, Fingerprint, Globe, KeyRound, MessageSquareText, ScanFace, ShieldCheck } from "lucide-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { newPinProblem } from "../../../src/app/lib/pin";
import { isValidUgandaNin, normalizeNin } from "../../../src/app/lib/nin";
import { toUgandaPhone } from "../../../src/app/lib/phone";
import { customerLoginLimiter, otpLimiter } from "../../../src/app/lib/rate-limiter";
import { TERMS_VERSION } from "../config";
import { LANGUAGES, tr, useLanguage } from "../i18n";
import { ApiError, api, messageOf, saveSession } from "../lib/api";
import { askBiometric, biometricName } from "../lib/lock";
import { useNav } from "../nav";
import { useKuula } from "../state";
import { C } from "../theme";
import type { SessionPayload } from "../types";
import { Banner, Button, Checkbox, ErrorBox, Field, Link, Logo, PhoneField, PinField, Steps, T, s, type LucideIcon } from "../ui";

const STORIES = [require("../../assets/story-1.jpg"), require("../../assets/story-2.jpg"), require("../../assets/story-3.jpg"), require("../../assets/story-4.jpg")];
const tooMany = (ms: number) => {
  const seconds = Math.ceil(ms / 1000);
  return tr("Too many attempts. Try again in {{time}}.", { time: seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s` });
};

export function Welcome() {
  const nav = useNav();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { notice } = useKuula();
  const code = useLanguage();
  const [slide, setSlide] = useState(0);
  // The photo always reaches just under the white panel, whatever the screen size or language.
  const [panel, setPanel] = useState(height * 0.4);
  const photo = height - panel + 30;
  useEffect(() => { const timer = setTimeout(() => setSlide((slide + 1) % STORIES.length), 7000); return () => clearTimeout(timer); }, [slide]);
  return <View style={{ flex: 1, backgroundColor: C.dark }}>
    <Image source={STORIES[slide]} style={{ position: "absolute", width, height: photo }} resizeMode="cover" accessibilityElementsHidden importantForAccessibility="no" />
    <View style={{ position: "absolute", width, height: photo, backgroundColor: "rgba(9,28,53,.34)" }} />
    <View style={[s.between, { paddingTop: insets.top + 12, paddingHorizontal: 20 }]}>
      <Logo light size={34} />
      <Pressable onPress={() => nav.navigate("Language")} accessibilityRole="button" accessibilityLabel={tr("App Language")} hitSlop={8} style={a.pill}>
        <Globe size={16} color="#fff" /><Text style={{ color: "#fff", fontWeight: "600" }}>{LANGUAGES.find((l) => l.code === code)?.native}</Text>
      </Pressable>
    </View>
    <View style={{ flex: 1 }} />
    <View onLayout={(e) => setPanel(e.nativeEvent.layout.height)} style={[a.panel, { paddingBottom: insets.bottom + 16, paddingHorizontal: Math.max(22, (width - 560) / 2) }]}>
      <View style={[s.row, { gap: 6, marginBottom: 4 }]}>{STORIES.map((_, i) => <View key={i} style={{ width: i === slide ? 26 : 8, height: 5, borderRadius: 3, backgroundColor: i === slide ? C.gold : "#C9D6E3" }} />)}</View>
      {notice ? <Banner>{notice}</Banner> : null}
      <T k="title" style={{ fontSize: 31, lineHeight: 37 }}>Access. Grow. Prosper.</T>
      <T color={C.muted}>Everyday credit for the traders and shop owners who keep Uganda moving.</T>
      <Button title="Create account" icon={ArrowRight} onPress={() => nav.navigate("SignUp")} style={{ marginTop: 6 }} />
      <Button title="Log in" kind="secondary" onPress={() => nav.navigate("Login")} />
      <T k="small" center raw>{`© ${new Date().getFullYear()} Kuula Microfinance Limited`}</T>
    </View>
  </View>;
}

function AuthPage({ icon: Icon, title, detail, children, onBack, step }: { icon?: LucideIcon; title: string; detail?: ReactNode; children: ReactNode; onBack?: () => void; step?: ReactNode }) {
  const nav = useNav();
  const insets = useSafeAreaInsets();
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.white }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <View style={[s.between, { paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 6 }]}>
      <Pressable onPress={onBack ?? nav.goBack} accessibilityRole="button" accessibilityLabel={tr("Go back")} hitSlop={10} style={a.back}><ArrowLeft size={21} color={C.navy} /></Pressable>
      <Logo size={27} /><View style={{ width: 44 }} />
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", padding: 22, gap: 18, paddingBottom: insets.bottom + 30 }}>
      {step}
      {Icon && <View style={a.bigIcon}><Icon size={27} color={C.blue} /></View>}
      <View style={{ gap: 6 }}><T k="title">{title}</T>{typeof detail === "string" ? <T color={C.muted}>{detail}</T> : detail}</View>
      {children}
    </ScrollView>
  </KeyboardAvoidingView>;
}

// The form survives a visit to the Terms or Privacy Notice because the screen stays open underneath.
export function SignUp() {
  const nav = useNav();
  const { setPendingPhone } = useKuula();
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [nin, setNin] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = () => {
    if (name.trim().length < 2) return setError("Enter your full name as it appears on your National ID.");
    if (!isValidUgandaNin(nin)) return setError("Enter the 14-character NIN from your National ID.");
    setError(""); setStep(2);
  };
  const create = async () => {
    const full = toUgandaPhone(phone);
    if (!/^\+2567\d{8}$/.test(full)) return setError("Enter a Uganda mobile number, for example 7XX XXX XXX.");
    const problem = newPinProblem(pin);
    if (problem) return setError(problem);
    if (!accepted) return setError("Accept the Terms of Service and Privacy Notice to continue.");
    setBusy(true); setError("");
    try {
      await api.signUp({ name: name.trim(), phone: full, pin, nationalId: normalizeNin(nin), acceptedTerms: true, termsVersion: TERMS_VERSION });
      setPendingPhone(full); setPin(""); nav.navigate("VerifyPhone");
    } catch (e) { setError(messageOf(e, "Could not create the account. Check your details and try again.")); }
    finally { setBusy(false); }
  };
  return <AuthPage step={<Steps step={step} of={2} />} onBack={step === 2 ? () => { setError(""); setStep(1); } : undefined}
    title={step === 1 ? "Create your account" : "Secure your account"} detail={step === 1 ? "Start with the details on your National ID." : "We'll text a code to this number to confirm it's yours."}>
    {step === 1 ? <>
      <Field label="Full name" value={name} onChange={setName} autoCapitalize="words" autoComplete="name" textContentType="name" placeholder="e.g. Nakato Aisha" maxLength={120} />
      <Field label="National ID number (NIN)" value={nin} onChange={(v) => setNin(normalizeNin(v).slice(0, 14))} autoCapitalize="characters" autoComplete="off" placeholder="14 characters, e.g. CM90…" />
      <ErrorBox>{error}</ErrorBox>
      <Button title="Continue" onPress={next} />
    </> : <>
      <PhoneField value={phone} onChange={setPhone} />
      <PinField label="Create a 4-digit PIN" value={pin} onChange={setPin} textContentType="newPassword" autoComplete="new-password" hint="You'll use this PIN to log in. Don't reuse your Mobile Money PIN." />
      <Checkbox checked={accepted} onChange={setAccepted}>I accept Kuula's Terms of Service and Privacy Notice.</Checkbox>
      <View style={[s.row, { gap: 22, flexWrap: "wrap" }]}><Link title="Terms of Service" onPress={() => nav.navigate("Terms")} /><Link title="Privacy Notice" onPress={() => nav.navigate("Privacy")} /></View>
      <ErrorBox>{error}</ErrorBox>
      <Button title={busy ? "Creating account…" : "Create account"} busy={busy} onPress={() => { void create(); }} />
    </>}
    <View style={a.foot}><T k="small">Already have an account?</T><Link title="Log in" onPress={() => nav.replace("Login")} /></View>
  </AuthPage>;
}

export function VerifyPhone() {
  const nav = useNav();
  const { pendingPhone, enter } = useKuula();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => { if (wait <= 0) return; const timer = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(timer); }, [wait]);
  const verify = async (value: string) => {
    if (busy || value.length !== 6) return;
    const check = otpLimiter.check();
    if (!check.allowed) return setError(tooMany(check.retryAfterMs));
    setBusy(true); setError("");
    try { const session = await api.verifyPhone(pendingPhone, value); otpLimiter.reset(); await enter(session); }
    catch (e) { setCode(""); setError(messageOf(e, "Verification failed. Try again.")); setBusy(false); }
  };
  const resend = async () => {
    setError(""); setSent(false); setWait(30);
    try { await api.resendOtp(pendingPhone); setSent(true); } catch (e) { setWait(0); setError(messageOf(e, "Couldn't resend the code.")); }
  };
  return <AuthPage icon={MessageSquareText} title="Enter the 6-digit code" onBack={() => nav.goBack()} detail={<T color={C.muted} values={{ phone: pendingPhone }}>{"We sent it by SMS to {{phone}}. It works for 10 minutes."}</T>}>
    <Pressable onPress={() => input.current?.focus()} accessible={false} style={[s.row, { gap: 8 }]}>
      {Array.from({ length: 6 }, (_, i) => <View key={i} style={[a.digit, i === code.length && { borderColor: C.blue }]}><Text style={{ fontSize: 24, fontWeight: "700", color: C.ink }}>{code[i] ?? ""}</Text></View>)}
      <TextInput ref={input} value={code} autoFocus keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} accessibilityLabel={tr("SMS code")} style={a.hiddenInput} caretHidden
        onChangeText={(text) => { const digits = text.replace(/\D/g, "").slice(0, 6); setCode(digits); if (digits.length === 6) void verify(digits); }} />
    </Pressable>
    <ErrorBox>{error}</ErrorBox>
    {sent && !error ? <T color={C.success} k="strong">A new code has been sent.</T> : null}
    <Button title={busy ? "Verifying…" : "Verify and continue"} busy={busy} disabled={code.length !== 6} onPress={() => { void verify(code); }} />
    <View style={a.foot}><T k="small">Didn't get a code?</T>{wait > 0 ? <T k="small" values={{ count: wait }}>{"Send another in {{count}}s"}</T> : <Link title="Send another" onPress={() => { void resend(); }} />}</View>
  </AuthPage>;
}

export function Login() {
  const nav = useNav();
  const { enter, notice } = useKuula();
  const [phone, setPhone] = useState("");
  const [secret, setSecret] = useState("");
  const [password, setPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<SessionPayload | null>(null);
  const [newPin, setNewPin] = useState("");
  const submit = async () => {
    const identifier = toUgandaPhone(phone);
    if (!identifier) return setError("Enter the phone number you signed up with.");
    if (password ? !secret : secret.length !== 4) return setError(password ? "Enter your password." : "Enter your 4-digit PIN.");
    const check = customerLoginLimiter.check();
    if (!check.allowed) return setError(tooMany(check.retryAfterMs));
    setBusy(true); setError("");
    try {
      const session = await api.login(identifier, secret);
      customerLoginLimiter.reset();
      if (password && session.user.hasPin === false) { setPending(session); setBusy(false); } else await enter(session);
    } catch (e) { if (!password) setSecret(""); setError(messageOf(e, "Could not log in. Try again.")); setBusy(false); }
  };
  const savePin = async () => {
    const problem = newPinProblem(newPin);
    if (problem || !pending) return setError(problem);
    setBusy(true); setError("");
    try { await saveSession(pending); await api.setPin(secret, newPin); await enter({ ...pending, user: { ...pending.user, hasPin: true } }); }
    catch (e) { setError(messageOf(e, "Could not save your PIN. Try again.")); setBusy(false); }
  };
  if (pending) return <AuthPage icon={KeyRound} title="Create your PIN" detail="Next time, log in with your phone number and this PIN. Your password stays as a backup." onBack={() => { void enter(pending); }}>
    <PinField label="New 4-digit PIN" value={newPin} onChange={setNewPin} hint="Don't reuse your Mobile Money PIN." textContentType="newPassword" />
    <ErrorBox>{error}</ErrorBox>
    <Button title={busy ? "Saving…" : "Save PIN and continue"} busy={busy} onPress={() => { void savePin(); }} />
    <Button title="Skip for now" kind="plain" onPress={() => { void enter(pending); }} />
  </AuthPage>;
  return <AuthPage title="Log in" detail="Use the phone number you signed up with.">
    {notice && !error ? <Banner>{notice}</Banner> : null}
    <PhoneField value={phone} onChange={setPhone} />
    {password
      ? <Field label="Password" value={secret} onChange={setSecret} secret autoComplete="current-password" textContentType="password" placeholder="Enter your password" />
      : <PinField label="PIN" value={secret} onChange={setSecret} autoComplete="current-password" textContentType="password" />}
    <View style={[s.between, { flexWrap: "wrap", columnGap: 16 }]}><Link title={password ? "Use PIN instead" : "Use password instead"} onPress={() => { setPassword(!password); setSecret(""); setError(""); }} /><Link title="Forgot PIN?" onPress={() => nav.navigate("Recover")} /></View>
    <ErrorBox>{error}</ErrorBox>
    <Button title={busy ? "Logging in…" : "Log in"} busy={busy} onPress={() => { void submit(); }} />
    <View style={a.foot}><T k="small">New to Kuula?</T><Link title="Create an account" onPress={() => nav.replace("SignUp")} /></View>
  </AuthPage>;
}

export function Recover() {
  const nav = useNav();
  const [step, setStep] = useState<"phone" | "code" | "done">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true); setError("");
    try { await work(); } catch (e) { setError(messageOf(e, fallback)); } finally { setBusy(false); }
  };
  const send = () => {
    if (!toUgandaPhone(phone)) return setError("Enter the phone number on your Kuula account.");
    void run(async () => { await api.requestPinReset(toUgandaPhone(phone)); setStep("code"); }, "Could not request a reset code.");
  };
  const save = () => {
    if (code.length !== 6) return setError("Enter the 6-digit SMS code.");
    const problem = newPinProblem(pin);
    if (problem) return setError(problem);
    void run(async () => { await api.confirmPinReset(toUgandaPhone(phone), code, pin); setStep("done"); }, "Could not reset your PIN. Try again.");
  };
  if (step === "done") return <AuthPage icon={ShieldCheck} title="PIN updated" detail="You can now log in with your new PIN."><Button title="Back to log in" onPress={nav.goBack} /></AuthPage>;
  if (step === "phone") return <AuthPage icon={KeyRound} title="Reset your PIN" detail="We'll text a code to the phone number on your account.">
    <PhoneField value={phone} onChange={setPhone} /><ErrorBox>{error}</ErrorBox><Button title={busy ? "Sending…" : "Send code"} busy={busy} onPress={send} />
  </AuthPage>;
  return <AuthPage icon={KeyRound} title="Choose a new PIN" detail="If this number has a Kuula account, a code is on its way by SMS." onBack={() => { setError(""); setStep("phone"); }}>
    <Field label="SMS code" value={code} onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} keyboard="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" placeholder="6-digit code" />
    <PinField label="New 4-digit PIN" value={pin} onChange={setPin} textContentType="newPassword" hint="Don't reuse your Mobile Money PIN." />
    <ErrorBox>{error}</ErrorBox>
    <Button title={busy ? "Saving…" : "Save new PIN"} busy={busy} onPress={save} />
    <View style={a.foot}><T k="small">Didn't get a code?</T><Link title="Send another" onPress={send} /></View>
  </AuthPage>;
}

/** Covers the whole app when it is opened again, until the fingerprint, face or PIN is confirmed. */
export function LockScreen() {
  const insets = useSafeAreaInsets();
  const { lock, enter, unlock, signOut } = useKuula();
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [biometric, setBiometric] = useState<string | null>(null);
  const scan = async () => { if (await askBiometric()) unlock(); };
  useEffect(() => { if (lock?.biometric) void biometricName().then((name) => { setBiometric(name); if (name) void scan(); }); }, [lock?.biometric]);
  if (!lock) return null;
  const check = async (value: string) => {
    const limit = customerLoginLimiter.check();
    if (!limit.allowed) { setSecret(""); return setError(tooMany(limit.retryAfterMs)); }
    setBusy(true); setError("");
    try {
      // The server checks the PIN, so a copied phone backup cannot be used to guess it.
      const session = await api.login(lock.phone, value);
      customerLoginLimiter.reset(); api.signOut(); await enter(session);
    } catch (e) { setSecret(""); setError(e instanceof ApiError && e.status === 401 ? "That PIN is not correct. Try again." : messageOf(e, "Could not log in. Try again.")); setBusy(false); }
  };
  const Icon = biometric?.includes("Face") ? ScanFace : Fingerprint;
  return <KeyboardAvoidingView accessibilityViewIsModal behavior={Platform.OS === "ios" ? "padding" : undefined} style={[StyleSheet.absoluteFill, { backgroundColor: C.navy }]}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", flexGrow: 1, justifyContent: "center", padding: 24, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, gap: 26 }}>
      <View style={{ alignItems: "center", gap: 18 }}><Logo light size={42} /><T k="title" color="#fff" center values={{ name: lock.firstName }}>{"Welcome back, {{name}}"}</T></View>
      <View style={[s.card, { padding: 20, gap: 16 }]}>
        {lock.hasPin
          ? <PinField label="Enter your 4-digit PIN" value={secret} editable={!busy} onChange={(v) => { setSecret(v); if (v.length === 4) void check(v); }} textContentType="password" />
          : <Field label="Password" value={secret} onChange={setSecret} secret textContentType="password" />}
        <ErrorBox>{error}</ErrorBox>
        <Button title={busy ? "Checking…" : "Unlock"} busy={busy} disabled={!secret} onPress={() => { void check(secret); }} />
        {biometric && <Button title="Use {{method}}" values={{ method: tr(biometric) }} kind="secondary" icon={Icon} onPress={() => { void scan(); }} />}
      </View>
      <View style={{ alignItems: "center" }}><Link light title="Not you, or forgot your PIN? Sign out" onPress={() => { void signOut(); }} /></View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

export const openWeb = (url: string) => { void Linking.openURL(url).catch(() => undefined); };

const a = StyleSheet.create({
  pill: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 14, minHeight: 40, borderRadius: 20, backgroundColor: "rgba(9,28,53,.6)" },
  panel: { backgroundColor: "#fff", borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 22, paddingTop: 24, gap: 12 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.pale, alignItems: "center", justifyContent: "center" },
  bigIcon: { width: 58, height: 58, borderRadius: 18, backgroundColor: C.light, alignItems: "center", justifyContent: "center" },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap" },
  digit: { flex: 1, height: 58, borderRadius: 13, borderWidth: 1.5, borderColor: "#B4C5D6", alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  hiddenInput: { ...StyleSheet.absoluteFill, opacity: 0.02, fontSize: 24 },
});
