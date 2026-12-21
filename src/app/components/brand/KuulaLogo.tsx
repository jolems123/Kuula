import { UiText, uiText } from "../../../i18n/ui-text";
interface KuulaMarkProps {
  size?: number;
  variant?: "solid" | "glass";
}

/** Approved B / Growth: three separated geometric strokes, navy and gold. */
export function KuulaMark({ size = 32, variant = "solid" }: KuulaMarkProps) {
  const fill = variant === "glass" ? "#fff" : "#103B70";
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" aria-hidden="true" focusable="false" style={{ flex: "none", display: "block" }}>
      <path fill={fill} d="M0 80 65 31V147L0 200Z"/>
      <path fill="#D5AC45" d="M77 76 177 0V52L77 128Z"/>
      <path fill={fill} d="M75 146 125 107 200 200H116Z"/>
    </svg>
  );
}

interface KuulaLogoProps {
  size?: number;
  /** "light" = white text for dark surfaces, "dark" = ink text for light surfaces. */
  tone?: "light" | "dark";
  subtitle?: string | null;
}

/** The one horizontal Kuula lockup used across the staff portal. */
export function KuulaLogo({ size = 32, tone = "dark", subtitle = "Staff portal" }: KuulaLogoProps) {
  return (
    <span className={`kx-logo kx-logo--${tone}`} aria-label={uiText("Kuula")}>
      <KuulaMark size={size} variant={tone === "light" ? "glass" : "solid"} />
      <span className="kx-logo__text">
        <b style={{ fontSize: Math.round(size * 0.53) }}><UiText text={"Kuula"} /></b>
        {subtitle && <small><UiText text={subtitle} /></small>}
      </span>
    </span>
  );
}
