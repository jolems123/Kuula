export const C = {
  navy: "#103B70", dark: "#0C2D54", blue: "#1768B5", light: "#E2EFFB", pale: "#F1F7FC", gold: "#D5AC45",
  ink: "#132C48", muted: "#56687C", line: "#DAE4EE", bg: "#F4F7FA", white: "#FFFFFF",
  danger: "#B42318", dangerBg: "#FEF3F2", success: "#14734C", successBg: "#EFFAF4", warn: "#7C5B14", warnBg: "#FFF9E8",
} as const;
export type Tone = "info" | "success" | "warn" | "danger" | "neutral";
export const TONES: Record<Tone, { fg: string; bg: string }> = {
  info: { fg: C.navy, bg: C.light }, success: { fg: C.success, bg: C.successBg }, warn: { fg: C.warn, bg: C.warnBg },
  danger: { fg: C.danger, bg: C.dangerBg }, neutral: { fg: "#42556C", bg: "#EAF0F6" },
};
