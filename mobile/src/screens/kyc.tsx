import DateTimePicker from "@react-native-community/datetimepicker";
import { Camera, CircleCheck, Clock3, ImageUp, Trash2, UserRound } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Image, Platform, Pressable, View, type ScrollViewInstance } from "react-native";
import { isValidUgandaNin, normalizeNin } from "../../../src/app/lib/nin";
import { date, tr, useLanguage } from "../i18n";
import { api, messageOf } from "../lib/api";
import { pickPhoto } from "../lib/photos";
import { useNav } from "../nav";
import { useKuula } from "../state";
import { C } from "../theme";
import type { KycStatus, Photo } from "../types";
import { Banner, Button, Card, Checkbox, Empty, ErrorBox, Field, Loading, Screen, Steps, T, s } from "../ui";

type Side = "front" | "back" | "portrait";
const SIDES: Array<{ side: Side; label: string; hint: string }> = [
  { side: "front", label: "Front of National ID", hint: "Show all four corners and readable text." },
  { side: "back", label: "Back of National ID", hint: "Keep the reverse side fully visible, without glare." },
  { side: "portrait", label: "Your portrait photograph", hint: "Look straight at the camera, without sunglasses, in good lighting." },
];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const adultLimit = () => { const now = new Date(); return new Date(now.getFullYear() - 18, now.getMonth(), now.getDate()); };

/** Date of birth as YYYY-MM-DD, chosen on the phone's own date wheel. */
export function BirthDate({ value, onChange, label = "Date of birth" }: { value: string; onChange: (value: string) => void; label?: string }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  if (Platform.OS === "web") return <Field label={label} value={value} onChange={onChange} placeholder="YYYY-MM-DD" rawPlaceholder maxLength={10} />;
  const current = value ? new Date(`${value}T12:00:00`) : new Date(1990, 0, 1);
  return <View style={{ gap: 6 }}>
    <T k="label">{label}</T>
    <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityLabel={`${tr(label)}: ${value ? date(current) : tr("Not set")}`} style={[s.input, { paddingHorizontal: 14 }]}>
      <T raw color={value ? C.ink : "#8A99A9"} style={{ fontSize: 16.5 }}>{value ? date(current, { day: "numeric", month: "long", year: "numeric" }) : tr("Choose your date of birth")}</T>
    </Pressable>
    {open && <DateTimePicker value={current} mode="date" display="spinner" maximumDate={adultLimit()} minimumDate={new Date(1920, 0, 1)}
      onChange={(event, next) => { if (Platform.OS === "android") setOpen(false); if (event.type !== "dismissed" && next) onChange(iso(next)); }} />}
  </View>;
}

export function PhotoButtons({ onPick, busy, disabled }: { onPick: (from: "camera" | "library") => void; busy?: boolean; disabled?: boolean }) {
  return <View style={{ flexDirection: "row", gap: 10 }}>
    <Button title="Take photo" icon={Camera} busy={busy} disabled={disabled} onPress={() => onPick("camera")} style={{ flex: 1, minHeight: 48, paddingHorizontal: 10 }} />
    <Button title="Choose photo" icon={ImageUp} kind="secondary" disabled={busy || disabled} onPress={() => onPick("library")} style={{ flex: 1, minHeight: 48, paddingHorizontal: 10 }} />
  </View>;
}

export function Kyc() {
  const nav = useNav();
  const { user, refresh } = useKuula();
  const scroll = useRef<ScrollViewInstance>(null);
  const [status, setStatus] = useState<KycStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [step, setStep] = useState(1);
  const [nin, setNin] = useState(isValidUgandaNin(user?.nationalId ?? "") ? user!.nationalId : "");
  const [name, setName] = useState(user?.fullName ?? "");
  const [dob, setDob] = useState(user?.dateOfBirth?.slice(0, 10) ?? "");
  const [photos, setPhotos] = useState<Partial<Record<Side, Photo>>>({});
  const [preparing, setPreparing] = useState<Side | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const legacy = status?.status === "pending" && status.method === "smile-id";
  const rejected = status?.status === "rejected" || legacy;
  useEffect(() => {
    api.kycStatus().then((kyc) => { setStatus(kyc); if (kyc.status === "verified" || (kyc.status === "pending" && kyc.method !== "smile-id")) setStep(3); })
      .catch(() => setError("Could not check identity status. You can still enter your details."))
      .finally(() => setChecking(false));
  }, []);
  const show = (next: number) => { setError(""); setStep(next); scroll.current?.scrollTo({ y: 0, animated: false }); };
  const toPhotos = () => {
    if (!isValidUgandaNin(nin)) return setError("Enter the 14-character NIN from your Uganda National ID.");
    if (name.trim().length < 2) return setError("Enter your full legal name.");
    const birthday = new Date(`${dob}T00:00:00.000Z`);
    if (!dob || Number.isNaN(birthday.getTime()) || birthday.toISOString().slice(0, 10) !== dob) return setError("Enter your correct date of birth.");
    const now = new Date();
    if (birthday.getTime() > Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate())) return setError("Kuula requires an applicant aged 18 or over");
    // The account only carries a masked NIN; catch an obvious mismatch before the photos are taken.
    const [prefix, suffix] = (user?.nationalId ?? "").split(/•+/);
    if (suffix !== undefined && !(normalizeNin(nin).startsWith(prefix) && normalizeNin(nin).endsWith(suffix))) return setError("The NIN must match the one you registered");
    show(2);
  };
  const pick = async (side: Side, from: "camera" | "library") => {
    setPreparing(side); setError("");
    try { const photo = await pickPhoto(from, { front: side === "portrait", maxEdge: 2000 }); if (photo) setPhotos((current) => ({ ...current, [side]: photo })); }
    catch (e) { setError(messageOf(e, "This photo could not be used. Take it again, or choose a JPG or PNG photo.")); }
    finally { setPreparing(null); }
  };
  const submit = async () => {
    const { front, back, portrait } = photos;
    if (!front || !back || !portrait) return setError("Capture the front and back of your National ID and a clear portrait photo.");
    if (!consent) return setError("Please consent to the secure processing of these identity photographs.");
    setBusy(true); setError("");
    try {
      const { kyc } = await api.submitKyc({ nationalId: normalizeNin(nin), fullName: name.trim(), dob, frontImage: front.dataUrl, backImage: back.dataUrl, portraitImage: portrait.dataUrl, photoConsent: true });
      setStatus({ status: kyc.status }); setPhotos({}); show(3);
      void refresh().catch(() => undefined);
    } catch (e) { setError(messageOf(e, "Could not send your documents. Check the connection and try again.")); }
    finally { setBusy(false); }
  };
  if (checking) return <Loading title="Checking status…" />;
  if (step === 3) {
    const verified = status?.status === "verified";
    return <Screen footer={<Button title={verified ? "Apply for a loan" : "Go to home"} onPress={() => (verified ? nav.replace("Apply") : nav.navigate("Tabs", { screen: "Home" }))} />}>
      <Empty icon={verified ? CircleCheck : Clock3} title={verified ? "Identity verified" : "Documents submitted"}
        detail={verified ? "Verified. You can continue with Kuula." : "An authorized Kuula officer is checking your photographs. We will notify you when the review is finished."} />
      {!verified && <Banner>You can fill in a loan application while you wait. It can be sent once your identity is approved.</Banner>}
      {!verified && <Button kind="secondary" title="Start my application" onPress={() => nav.replace("Apply")} />}
    </Screen>;
  }
  return <Screen scrollRef={scroll} footer={<>
    <ErrorBox>{error}</ErrorBox>
    {step === 1 ? <Button title="Continue to photos" onPress={toPhotos} /> : <Button title={busy ? "Uploading securely…" : "Submit ID and portrait"} busy={busy} disabled={!!preparing} onPress={() => { void submit(); }} />}
    {step === 2 && <Button kind="plain" title="Back to ID details" disabled={busy} onPress={() => show(1)} />}
  </>}>
    <Steps step={step} of={3} />
    {rejected && <Banner tone="warn" title="Identity verification rejected">
      <T k="small" color={C.warn} raw={!legacy && !!status?.decisionReason}>{legacy ? "The previous identity capture service was retired. Use the new photo upload instead." : status?.decisionReason || "Your document photographs need to be retaken."}</T>
      <T k="small" color={C.warn}>You must replace all three photographs, even if only one photo was rejected.</T>
    </Banner>}
    {step === 1 ? <>
      <View style={{ gap: 6 }}><T k="title">Confirm your National ID</T><T color={C.muted}>Enter the details printed on your Uganda National ID.</T></View>
      <Field label="National ID number (NIN)" value={nin} onChange={(v) => setNin(normalizeNin(v).slice(0, 14))} autoCapitalize="characters" autoComplete="off" placeholder="14-character NIN" hint={user?.nationalId.includes("•") ? tr("Re-enter the NIN you registered with:") + " " + user.nationalId : undefined} />
      <Field label="Full legal name" value={name} onChange={setName} autoCapitalize="words" autoComplete="name" maxLength={120} />
      <BirthDate value={dob} onChange={setDob} />
    </> : <>
      <View style={{ gap: 6 }}><T k="title">Capture your ID and portrait</T><T color={C.muted}>Photograph the front and back of the original card, then take a clear portrait of yourself.</T></View>
      {SIDES.map(({ side, label, hint }) => { const photo = photos[side]; return <Card key={side}>
        <View style={[s.row, { gap: 12 }]}>
          <View style={[s.icon, { backgroundColor: photo ? C.successBg : C.light }]}>{photo ? <CircleCheck size={21} color={C.success} /> : side === "portrait" ? <UserRound size={21} color={C.blue} /> : <Camera size={21} color={C.blue} />}</View>
          <View style={s.fill}><T k="strong">{label}</T><T k="small">{hint}</T></View>
        </View>
        {photo && <Image source={{ uri: photo.uri }} style={{ width: "100%", height: 190, borderRadius: 12, backgroundColor: C.bg }} resizeMode="contain" accessibilityLabel={tr(label)} />}
        {photo ? <Button title="Remove photo" kind="secondary" icon={Trash2} disabled={busy} onPress={() => setPhotos((current) => ({ ...current, [side]: undefined }))} />
          : <PhotoButtons busy={preparing === side} disabled={busy || (!!preparing && preparing !== side)} onPick={(from) => { void pick(side, from); }} />}
      </Card>; })}
      <Checkbox checked={consent} onChange={setConsent}>I consent to Kuula collecting and securely storing my National ID photographs and portrait for manual identity review. I understand that these images are sensitive personal data.</Checkbox>
    </>}
    <T k="small">Kuula keeps identity records private and uses them only for lawful identity checks and credit assessment.</T>
  </Screen>;
}
