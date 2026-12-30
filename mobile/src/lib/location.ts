import * as Location from "expo-location";

export interface Point { latitude: number; longitude: number }
export { pixelToPoint, pointToPixel } from "../../../src/app/lib/location";

/** One reading, only when the customer taps the button. Approximate; the customer then moves the pin. */
export async function currentLocation(): Promise<Point & { accuracy: number; capturedAt: string }> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new Error("Location access is off. Allow location for Kuula in your phone settings, or place the pin on the map yourself.");
  const notFound = "Your phone could not find its location. Turn on location services and try near a window or outdoors, or place the pin on the map yourself.";
  let reading: Location.LocationObject | null = null;
  try {
    reading = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((resolve) => { setTimeout(() => resolve(null), 20_000); }),
    ]) ?? await Location.getLastKnownPositionAsync();
  } catch { throw new Error(notFound); }
  if (!reading) throw new Error(notFound);
  const { latitude, longitude, accuracy } = reading.coords;
  return { latitude, longitude, accuracy: Math.round(accuracy ?? 0), capturedAt: new Date().toISOString() };
}
