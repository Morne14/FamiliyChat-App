import { Image } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';

// Phone cameras produce 3-5 MB originals; everything uploaded used to go up at full size and every viewer then
// downloaded it at full size. Shrinking to ~1600px / JPEG 70% makes a photo roughly 250 KB.
// GIFs/WebP are left alone (re-encoding would flatten the animation). Any failure falls back to the original so
// a compression problem can never stop something from sending.
const sizeOf = (uri) => new Promise((resolve, reject) => Image.getSize(uri, (width, height) => resolve({ width, height }), reject));

export const compressImage = async (uri, mimeType, { maxEdge = 1600, quality = 0.7 } = {}) => {
  if (!uri || !mimeType || !mimeType.startsWith('image/') || /gif|webp/i.test(mimeType)) {
    return { uri, mimeType, compressed: false };
  }
  try {
    const { width, height } = await sizeOf(uri);
    const longest = Math.max(width, height);
    const actions = longest > maxEdge
      ? [{ resize: width >= height ? { width: maxEdge } : { height: maxEdge } }]
      : [];
    const out = await ImageManipulator.manipulateAsync(uri, actions, { compress: quality, format: ImageManipulator.SaveFormat.JPEG });
    return { uri: out.uri, mimeType: 'image/jpeg', compressed: true };
  } catch {
    return { uri, mimeType, compressed: false };
  }
};
