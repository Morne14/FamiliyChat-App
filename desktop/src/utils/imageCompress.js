// Shrinks photos before upload (same idea as the Android app): a 3-5 MB original becomes roughly 150-300 KB.
// GIF/WebP/SVG are left alone (re-encoding would flatten animation). Any failure falls back to the original file,
// so compression can never stop something from sending.
export const compressImage = async (file, { maxEdge = 1600, quality = 0.7 } = {}) => {
  try {
    if (!file?.type?.startsWith('image/') || /gif|webp|svg/i.test(file.type)) return file;
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // PNG transparency -> white instead of black
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file; // never make it bigger
    return new File([blob], (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
};
