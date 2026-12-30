import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import type { Photo } from "../types";

const MAX_BYTES = 5 * 1024 * 1024;

/** Makes a readable JPEG under 5 MB, whatever the camera produced (including iPhone HEIC). */
async function prepare(asset: ImagePicker.ImagePickerAsset, maxEdge: number): Promise<Photo> {
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > maxEdge) context.resize(asset.width >= asset.height ? { width: maxEdge } : { height: maxEdge });
  const image = await context.renderAsync();
  for (const compress of [0.85, 0.72, 0.6]) {
    const saved = await image.saveAsync({ compress, format: SaveFormat.JPEG, base64: true });
    const base64 = (saved.base64 ?? "").replace(/^data:[^,]*,/, "");
    if (base64 && base64.length * 0.75 <= MAX_BYTES) return { uri: saved.uri, dataUrl: `data:image/jpeg;base64,${base64}` };
  }
  throw new Error("This photo is too large even after resizing");
}
/** Resolves to null when the customer cancels. The photo library needs no permission. */
export async function pickPhoto(from: "camera" | "library", { front = false, maxEdge = 1600 } = {}): Promise<Photo | null> {
  if (from === "camera") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error("Camera access is off. Allow the camera for Kuula in your phone settings, or choose a saved photo.");
  }
  const result = from === "camera"
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1, cameraType: front ? ImagePicker.CameraType.front : ImagePicker.CameraType.back })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
  if (result.canceled || !result.assets[0]) return null;
  try { return await prepare(result.assets[0], maxEdge); }
  catch { throw new Error("This photo could not be used. Take it again, or choose a JPG or PNG photo."); }
}
