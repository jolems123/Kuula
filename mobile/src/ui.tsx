import { ChevronDown, ChevronRight, Check, CircleAlert, CircleCheck, Eye, EyeOff, Info, type LucideIcon, RefreshCw } from "lucide-react-native";
import { useState, type ReactNode, type Ref } from "react";
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
  type KeyboardTypeOptions, type ScrollViewInstance, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { tr, ugx, useLanguage } from "./i18n";
import { C, TONES, type Tone } from "./theme";

export type { LucideIcon };

// ── Text ────────────────────────────────────────────────────────────────────
type TextKind = "title" | "heading" | "body" | "small" | "label" | "strong" | "money";
/** Translated wording. Use `raw` for names, amounts and anything a person or the server typed. */
export function T({ children, k = "body", color, center, raw, style, values }: {
  children: ReactNode; k?: TextKind; color?: string; center?: boolean; raw?: boolean; style?: StyleProp<TextStyle>; values?: Record<string, string | number>;
}) {
  useLanguage();
  const heading = k === "title" || k === "heading";
  return <Text accessibilityRole={heading ? "header" : undefined} maxFontSizeMultiplier={1.6}
    style={[s[k], color ? { color } : null, center ? s.center : null, style]}>{!raw && typeof children === "string" ? tr(children, values) : children}</Text>;
}

export function KuulaMark({ size = 32, light }: { size?: number; light?: boolean }) {
  const fill = light ? "#fff" : C.navy;
  return <Svg width={size} height={size} viewBox="0 0 200 200">
    <Path fill={fill} d="M0 80 65 31V147L0 200Z" /><Path fill={C.gold} d="M77 76 177 0V52L77 128Z" /><Path fill={fill} d="M75 146 125 107 200 200H116Z" />
  </Svg>;
}
export function Logo({ light, size = 32 }: { light?: boolean; size?: number }) {
  return <View accessible accessibilityLabel="Kuula" style={[s.row, { gap: 10 }]}>
    <KuulaMark size={size} light={light} /><Text style={{ fontSize: size * 0.72, fontWeight: "800", letterSpacing: -0.5, color: light ? "#fff" : C.ink }}>Kuula</Text>
  </View>;
}

// ── Layout ──────────────────────────────────────────────────────────────────
export function Screen({ children, footer, onRefresh, refreshing = false, scrollRef, pad = true, style }: {
  children: ReactNode; footer?: ReactNode; onRefresh?: () => void; refreshing?: boolean; scrollRef?: Ref<ScrollViewInstance>; pad?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  return <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 96 : 0}>
    <ScrollView ref={scrollRef} style={s.fill} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={[s.column, pad && s.content, { paddingBottom: footer ? 20 : insets.bottom + 28 }, style]}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.blue} colors={[C.blue]} /> : undefined}>
      {children}
    </ScrollView>
    {footer && <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 14) }]}><View style={[s.column, { gap: 8, maxWidth: 688 }]}>{footer}</View></View>}
  </KeyboardAvoidingView>;
}
export function Card({ children, style, onPress, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; label?: string }) {
  if (!onPress) return <View style={[s.card, style]}>{children}</View>;
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.card, style, pressed && s.pressed]}>{children}</Pressable>;
}
export function Section({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return <View style={{ gap: 10 }}><View style={{ gap: 3 }}><T k="heading">{title}</T>{detail ? <T k="small">{detail}</T> : null}</View>{children}</View>;
}

// ── Controls ────────────────────────────────────────────────────────────────
export function Button({ title, onPress, kind = "primary", busy, disabled, icon: Icon, values, style }: {
  title: string; onPress: () => void; kind?: "primary" | "secondary" | "plain" | "danger" | "light"; busy?: boolean; disabled?: boolean;
  icon?: LucideIcon; values?: Record<string, string | number>; style?: StyleProp<ViewStyle>;
}) {
  useLanguage();
  const off = disabled || busy;
  const color = kind === "primary" || kind === "danger" ? "#fff" : kind === "light" ? C.navy : C.blue;
  return <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }}
    style={({ pressed }) => [s.button, s[`button_${kind}`], off && (kind === "primary" || kind === "danger") && s.buttonOff, off && s.dim, pressed && s.pressed, style]}>
    {busy ? <ActivityIndicator color={color} /> : Icon ? <Icon size={19} color={color} /> : null}
    <Text maxFontSizeMultiplier={1.4} style={[s.buttonText, { color }]}>{tr(title, values)}</Text>
  </Pressable>;
}
export function Link({ title, onPress, light }: { title: string; onPress: () => void; light?: boolean }) {
  useLanguage();
  return <Pressable onPress={onPress} accessibilityRole="button" hitSlop={12} style={{ paddingVertical: 6 }}>
    <Text style={[s.link, light && { color: "#fff" }]}>{tr(title)}</Text>
  </Pressable>;
}

interface FieldProps extends Pick<TextInputProps, "autoCapitalize" | "autoComplete" | "textContentType" | "maxLength" | "multiline" | "autoFocus" | "onSubmitEditing" | "returnKeyType"> {
  label: string; value: string; onChange?: (value: string) => void; placeholder?: string; hint?: string; error?: string; prefix?: string;
  keyboard?: KeyboardTypeOptions; secret?: boolean; editable?: boolean; rawPlaceholder?: boolean;
}
export function Field({ label, value, onChange, placeholder, hint, error, prefix, keyboard, secret, editable = true, multiline, rawPlaceholder, ...rest }: FieldProps) {
  useLanguage();
  const [shown, setShown] = useState(false);
  const [focus, setFocus] = useState(false);
  return <View style={{ gap: 6 }}>
    <T k="label">{label}</T>
    <View style={[s.input, multiline && { minHeight: 92, alignItems: "flex-start" }, focus && s.inputFocus, !!error && s.inputError, !editable && s.inputOff]}>
      {prefix && <Text style={s.prefix}>{prefix}</Text>}
      <TextInput {...rest} multiline={multiline} value={value} onChangeText={onChange} editable={editable} keyboardType={keyboard} secureTextEntry={secret && !shown}
        placeholder={placeholder ? (rawPlaceholder ? placeholder : tr(placeholder)) : undefined} placeholderTextColor="#8A99A9" accessibilityLabel={tr(label)}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} maxFontSizeMultiplier={1.4}
        style={[s.inputText, multiline && { paddingTop: 13, textAlignVertical: "top" }, !editable && { color: C.muted }]} />
      {secret && <Pressable onPress={() => setShown(!shown)} hitSlop={10} accessibilityRole="button" accessibilityLabel={tr(shown ? "Hide PIN" : "Show PIN")} style={{ paddingHorizontal: 12 }}>
        {shown ? <EyeOff size={20} color={C.muted} /> : <Eye size={20} color={C.muted} />}
      </Pressable>}
    </View>
    {error ? <T k="small" color={C.danger}>{error}</T> : hint ? <T k="small">{hint}</T> : null}
  </View>;
}
/** Whole Uganda shillings, shown with commas while the customer types. */
export function MoneyField({ value, onChange, ...rest }: Omit<FieldProps, "value" | "onChange" | "prefix" | "keyboard"> & { value: number; onChange: (value: number) => void }) {
  return <Field {...rest} prefix="UGX" keyboard="number-pad" value={value ? ugx(value).slice(4) : ""} placeholder="0" rawPlaceholder
    onChange={(text) => onChange(Number(text.replace(/\D/g, "").slice(0, 12)))} />;
}
export function PhoneField({ label = "Phone number", ...rest }: Omit<FieldProps, "label"> & { label?: string }) {
  return <Field {...rest} label={label} prefix="+256" keyboard="phone-pad" autoComplete="tel" textContentType="telephoneNumber" placeholder="7XX XXX XXX" rawPlaceholder maxLength={16} />;
}
export function PinField(props: Omit<FieldProps, "keyboard" | "secret" | "maxLength" | "onChange"> & { onChange: (value: string) => void }) {
  return <Field placeholder="4 digits" {...props} secret keyboard="number-pad" maxLength={4} onChange={(text) => props.onChange(text.replace(/\D/g, "").slice(0, 4))} />;
}
export function Checkbox({ checked, onChange, children, error, disabled }: { checked: boolean; onChange: (value: boolean) => void; children: ReactNode; error?: string; disabled?: boolean }) {
  return <View style={{ gap: 6 }}>
    <Pressable onPress={() => onChange(!checked)} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} style={[s.row, { alignItems: "flex-start", gap: 12, minHeight: 44, paddingVertical: 6 }]}>
      <View style={[s.box, checked && s.boxOn, !!error && s.inputError]}>{checked && <Check size={16} color="#fff" strokeWidth={3} />}</View>
      <View style={s.fill}>{typeof children === "string" ? <T k="small" color={C.ink} style={{ fontSize: 14.5, lineHeight: 21 }}>{children}</T> : children}</View>
    </Pressable>
    {error ? <T k="small" color={C.danger}>{error}</T> : null}
  </View>;
}
export function Chip({ title, on, onPress, values }: { title: string; on: boolean; onPress: () => void; values?: Record<string, string | number> }) {
  useLanguage();
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={({ pressed }) => [s.chip, on && s.chipOn, pressed && s.pressed]}>
    <Text maxFontSizeMultiplier={1.4} style={[s.chipText, on && { color: "#fff" }]}>{tr(title, values)}</Text>
  </Pressable>;
}
export const Chips = ({ children }: { children: ReactNode }) => <View style={s.chips}>{children}</View>;

/** A field that opens a list from the bottom of the screen. */
export function Picker({ label, value, options, onChange, placeholder, error }: {
  label: string; value: string; options: ReadonlyArray<{ value: string; label: string }>; onChange: (value: string) => void; placeholder: string; error?: string;
}) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const chosen = options.find((o) => o.value === value);
  return <View style={{ gap: 6 }}>
    <T k="label">{label}</T>
    <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${tr(label)}: ${tr(chosen?.label ?? placeholder)}`} style={[s.input, { paddingHorizontal: 14 }, !!error && s.inputError]}>
      <Text style={[s.inputText, { flex: 1, paddingHorizontal: 0, paddingVertical: 13 }, !chosen && { color: "#8A99A9" }]}>{tr(chosen?.label ?? placeholder)}</Text>
      <ChevronDown size={18} color={C.muted} />
    </Pressable>
    {error ? <T k="small" color={C.danger}>{error}</T> : null}
    <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
      <Pressable style={s.backdrop} onPress={() => setOpen(false)} accessibilityLabel={tr("Close")} />
      <View style={[s.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={s.grip} /><T k="heading" style={{ marginBottom: 6 }}>{label}</T>
        <ScrollView>{options.map((o) => <Pressable key={o.value} onPress={() => { onChange(o.value); setOpen(false); }} accessibilityRole="button" accessibilityState={{ selected: o.value === value }} style={({ pressed }) => [s.option, pressed && s.pressed]}>
          <T style={s.fill} color={o.value === value ? C.blue : C.ink}>{o.label}</T>{o.value === value && <Check size={20} color={C.blue} />}
        </Pressable>)}</ScrollView>
      </View>
    </Modal>
  </View>;
}

// ── Showing information ─────────────────────────────────────────────────────
export function Banner({ tone = "info", title, children, raw }: { tone?: Tone; title?: string; children?: ReactNode; raw?: boolean }) {
  const { fg, bg } = TONES[tone];
  const Icon = tone === "success" ? CircleCheck : tone === "danger" || tone === "warn" ? CircleAlert : Info;
  return <View accessibilityRole={tone === "danger" ? "alert" : undefined} accessibilityLiveRegion="polite" style={[s.banner, { backgroundColor: bg }]}>
    <Icon size={19} color={fg} style={{ marginTop: 1 }} />
    <View style={[s.fill, { gap: 4 }]}>{title ? <T k="strong" color={fg}>{title}</T> : null}
      {typeof children === "string" ? <T k="small" color={fg} raw={raw} style={{ fontSize: 14, lineHeight: 20 }}>{children}</T> : children}</View>
  </View>;
}
/** With `onRetry` the message comes with a button, for screens that failed to load. */
export const ErrorBox = ({ children, onRetry }: { children?: string | null; onRetry?: () => void }) => (!children ? null : <>
  <Banner tone="danger">{children}</Banner>{onRetry && <Button title="Try again" icon={RefreshCw} kind="secondary" onPress={onRetry} />}</>);
export function Badge({ title, tone }: { title: string; tone: Tone }) {
  return <View style={[s.badge, { backgroundColor: TONES[tone].bg }]}><T style={{ fontSize: 12.5, lineHeight: 17, fontWeight: "700" }} color={TONES[tone].fg}>{title}</T></View>;
}
/** `translate` is for values that are app wording, such as a status. */
export function Row({ label, value, bold, last, translate }: { label: string; value: string; bold?: boolean; last?: boolean; translate?: boolean }) {
  return <View style={[s.infoRow, last && { borderBottomWidth: 0 }]}>
    <T k="small" style={{ flex: 1, fontSize: 14 }}>{label}</T>
    <T raw={!translate} k={bold ? "strong" : "body"} style={{ flex: 1.3, textAlign: "right", fontSize: 14.5 }}>{value}</T>
  </View>;
}
export function MenuRow({ icon: Icon, title, detail, onPress, danger, last, right, rawDetail }: {
  icon?: LucideIcon; title: string; detail?: string; onPress?: () => void; danger?: boolean; last?: boolean; right?: ReactNode; rawDetail?: boolean;
}) {
  const color = danger ? C.danger : C.blue;
  return <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined} style={({ pressed }) => [s.menuRow, last && { borderBottomWidth: 0 }, pressed && s.pressed]}>
    {Icon && <View style={[s.icon, { backgroundColor: danger ? C.dangerBg : C.pale }]}><Icon size={19} color={color} /></View>}
    <View style={[s.fill, { gap: 2 }]}><T k="strong" color={danger ? C.danger : C.ink}>{title}</T>{detail ? <T k="small" raw={rawDetail}>{detail}</T> : null}</View>
    {right ?? (onPress ? <ChevronRight size={18} color="#A9B8C7" /> : null)}
  </Pressable>;
}
export function Empty({ icon: Icon, title, detail, children }: { icon: LucideIcon; title: string; detail?: string; children?: ReactNode }) {
  return <View style={s.empty}><View style={s.emptyIcon}><Icon size={30} color={C.blue} /></View><T k="heading" center>{title}</T>{detail ? <T center color={C.muted}>{detail}</T> : null}{children}</View>;
}
export function Loading({ title = "Loading…" }: { title?: string }) {
  return <View style={[s.empty, { paddingTop: 80 }]}><ActivityIndicator size="large" color={C.blue} /><T color={C.muted} center>{title}</T></View>;
}
export function Progress({ percent }: { percent: number }) {
  return <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }} style={s.track}><View style={[s.fillBar, { width: `${Math.max(0, Math.min(100, percent))}%` }]} /></View>;
}
export function Steps({ step, of }: { step: number; of: number }) {
  return <View style={{ gap: 8 }}><View style={[s.row, { gap: 6 }]}>{Array.from({ length: of }, (_, i) => <View key={i} style={[s.stepBar, i < step && { backgroundColor: C.blue }]} />)}</View>
    <T k="small" values={{ step, total: of }}>{"Step {{step}} of {{total}}"}</T></View>;
}

export const s = StyleSheet.create({
  fill: { flex: 1 }, row: { flexDirection: "row", alignItems: "center" }, between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }, center: { textAlign: "center" },
  title: { fontSize: 26, lineHeight: 32, fontWeight: "800", color: C.ink, letterSpacing: -0.4 }, heading: { fontSize: 18, lineHeight: 24, fontWeight: "700", color: C.ink },
  body: { fontSize: 15.5, lineHeight: 22, color: C.ink }, small: { fontSize: 13.5, lineHeight: 19, color: C.muted }, label: { fontSize: 14.5, lineHeight: 20, fontWeight: "600", color: C.ink },
  strong: { fontSize: 15.5, lineHeight: 21, fontWeight: "700", color: C.ink }, money: { fontSize: 32, lineHeight: 39, fontWeight: "800", color: C.ink, letterSpacing: -0.8 },
  content: { padding: 16, gap: 16 }, column: { width: "100%", maxWidth: 720, alignSelf: "center" }, footer: { backgroundColor: "#fff", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  card: { backgroundColor: "#fff", borderRadius: 16, padding: 16, gap: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  pressed: { opacity: 0.75 }, dim: { opacity: 0.6 },
  button: { minHeight: 52, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12, flexDirection: "row", gap: 9, alignItems: "center", justifyContent: "center" },
  button_primary: { backgroundColor: C.blue }, button_danger: { backgroundColor: C.danger }, button_secondary: { backgroundColor: "#fff", borderWidth: 1.5, borderColor: "#B9CDE0" },
  button_plain: { backgroundColor: "transparent", minHeight: 44 }, button_light: { backgroundColor: "#fff" }, buttonOff: { backgroundColor: "#7D93A9" }, buttonText: { fontSize: 16.5, fontWeight: "700", textAlign: "center", flexShrink: 1 },
  link: { color: C.blue, fontSize: 15, fontWeight: "600" },
  input: { flexDirection: "row", alignItems: "center", minHeight: 52, borderRadius: 12, borderWidth: 1.5, borderColor: "#B4C5D6", backgroundColor: "#fff", overflow: "hidden" },
  inputFocus: { borderColor: C.blue }, inputError: { borderColor: C.danger }, inputOff: { backgroundColor: "#EEF2F6" }, prefix: { paddingLeft: 14, fontSize: 16, fontWeight: "600", color: C.muted },
  inputText: { flex: 1, fontSize: 16.5, color: C.ink, paddingHorizontal: 14, paddingVertical: 12, minWidth: 0 },
  box: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: "#8FA6BC", alignItems: "center", justifyContent: "center", backgroundColor: "#fff" }, boxOn: { backgroundColor: C.blue, borderColor: C.blue },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 9 }, chip: { minHeight: 44, borderRadius: 22, paddingHorizontal: 15, paddingVertical: 10, borderWidth: 1.5, borderColor: "#B9CDE0", backgroundColor: "#fff", justifyContent: "center", maxWidth: "100%" },
  chipOn: { backgroundColor: C.navy, borderColor: C.navy }, chipText: { fontSize: 14.5, fontWeight: "600", color: C.ink },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(12,29,48,.5)" }, sheet: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "78%", backgroundColor: "#fff", borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 10 },
  grip: { alignSelf: "center", width: 42, height: 5, borderRadius: 3, backgroundColor: "#CBD7E3", marginBottom: 14 }, option: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  banner: { flexDirection: "row", gap: 10, borderRadius: 14, padding: 14 }, badge: { alignSelf: "flex-start", borderRadius: 20, paddingHorizontal: 11, paddingVertical: 5 },
  infoRow: { flexDirection: "row", gap: 12, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 13, minHeight: 62, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", paddingHorizontal: 24, paddingVertical: 40, gap: 12 }, emptyIcon: { width: 68, height: 68, borderRadius: 34, backgroundColor: C.light, alignItems: "center", justifyContent: "center" },
  track: { height: 9, borderRadius: 5, backgroundColor: "#DCE7F1", overflow: "hidden" }, fillBar: { height: 9, borderRadius: 5, backgroundColor: C.gold }, stepBar: { flex: 1, height: 5, borderRadius: 3, backgroundColor: "#D3DEE9" },
});
