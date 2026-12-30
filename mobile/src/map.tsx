import { LocateFixed, MapPin, Minus, Plus } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import { Image, PanResponder, Pressable, StyleSheet, View } from "react-native";
import { tr } from "./i18n";
import { pixelToPoint, pointToPixel, type Point } from "./lib/location";
import { openWeb } from "./screens/auth";
import { C } from "./theme";
import { T } from "./ui";

const HEIGHT = 300;
const TILE = 256;
const KAMPALA = { latitude: 0.3476, longitude: 32.5825 };

/** Drag the map until the pin in the middle sits on the business. Only visible map squares are loaded. */
export function PinMap({ point, onChange, onLocate, locating }: { point: Point | null; onChange: (point: Point) => void; onLocate: () => void; locating: boolean }) {
  const [view, setView] = useState({ center: point ?? KAMPALA, zoom: point ? 17 : 12 });
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const last = useRef(point);
  // A new reading from the location button moves the map; the customer's own dragging does not loop back.
  if (point && last.current !== point && (Math.abs(point.latitude - view.center.latitude) > 1e-7 || Math.abs(point.longitude - view.center.longitude) > 1e-7)) { last.current = point; setView({ center: point, zoom: Math.max(view.zoom, 16) }); }
  const latest = useRef({ view, onChange }); latest.current = { view, onChange };
  const from = useRef<Point>(view.center);
  const responder = useMemo(() => {
    const moved = (dx: number, dy: number) => { const { zoom } = latest.current.view; const start = pointToPixel(from.current, zoom); return pixelToPoint(start.x - dx, start.y - dy, zoom); };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true, onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => { from.current = latest.current.view.center; setFailed(false); },
      onPanResponderMove: (_, g) => setView((v) => ({ ...v, center: moved(g.dx, g.dy) })),
      onPanResponderRelease: (_, g) => { if (Math.hypot(g.dx, g.dy) > 2) { const next = moved(g.dx, g.dy); last.current = next; latest.current.onChange(next); } },
    });
  }, []);
  const { center, zoom } = view;
  const origin = pointToPixel(center, zoom);
  const count = 2 ** zoom;
  const tiles = [];
  if (width) for (let y = Math.floor((origin.y - HEIGHT / 2) / TILE); y <= Math.floor((origin.y + HEIGHT / 2) / TILE); y++) {
    if (y < 0 || y >= count) continue;
    for (let x = Math.floor((origin.x - width / 2) / TILE); x <= Math.floor((origin.x + width / 2) / TILE); x++) {
      tiles.push(<Image key={`${zoom}/${x}/${y}`} onError={() => setFailed(true)} source={{ uri: `https://tile.openstreetmap.org/${zoom}/${((x % count) + count) % count}/${y}.png`, headers: { "User-Agent": "KuulaApp (com.kuula.app)" } }}
        style={{ position: "absolute", width: TILE, height: TILE, left: x * TILE - origin.x + width / 2, top: y * TILE - origin.y + HEIGHT / 2 }} />);
    }
  }
  const step = (by: number) => setView((v) => ({ ...v, zoom: Math.max(6, Math.min(19, v.zoom + by)) }));
  const control = (label: string, Icon: typeof Plus, onPress: () => void) => <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={tr(label)} style={m.control}><Icon size={21} color={C.navy} /></Pressable>;
  return <View style={{ gap: 8 }}>
    <View style={m.frame} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View style={StyleSheet.absoluteFill} accessible accessibilityLabel={tr("Map. Drag to move the pin.")} {...responder.panHandlers}>{tiles}</View>
      <View pointerEvents="none" style={{ position: "absolute", left: width / 2 - 21, top: HEIGHT / 2 - 41 }}><MapPin size={42} color="#fff" fill={C.danger} strokeWidth={1.6} /></View>
      <View style={m.controls}>{control("Zoom in", Plus, () => step(1))}{control("Zoom out", Minus, () => step(-1))}{control(locating ? "Finding your location…" : "Use my current location", LocateFixed, onLocate)}</View>
      <Pressable onPress={() => openWeb("https://www.openstreetmap.org/copyright")} accessibilityRole="link" style={m.credit}><T raw style={{ fontSize: 11, lineHeight: 15 }}>© OpenStreetMap contributors</T></Pressable>
    </View>
    {failed && <T k="small" color={C.warn}>Some of the map could not load. Check your connection, or describe the place in the address field.</T>}
  </View>;
}
const m = StyleSheet.create({
  frame: { height: HEIGHT, borderRadius: 14, overflow: "hidden", backgroundColor: "#DDE6EC" },
  controls: { position: "absolute", right: 10, top: 10, gap: 8 }, control: { width: 44, height: 44, borderRadius: 12, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "#B9C8D6" },
  credit: { position: "absolute", right: 0, bottom: 0, backgroundColor: "rgba(255,255,255,.88)", paddingHorizontal: 7, paddingVertical: 3 },
});
