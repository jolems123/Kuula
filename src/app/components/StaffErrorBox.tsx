import { useEffect, useRef } from "react";

/** Staff forms are long and act from the bottom, so a new error is brought into view. */
export function ErrorBox({ value }: { value: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (value) box.current?.scrollIntoView({ block: "center" }); }, [value]);
  if (!value) return null;
  return <div ref={box} role="alert" style={{ padding: 11, borderRadius: 9, background: "#FEF2F2", color: "#991B1B", marginBottom: 12, fontSize: 13 }}>{value}</div>;
}
