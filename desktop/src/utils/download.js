// Saves a (signed) media URL to disk. A plain <a download> is ignored for cross-origin URLs, so the file is
// fetched into a blob first; Electron then shows its normal "Save as" dialog.
export const fileNameFor = (stored, fallback = 'familychat-file') => {
  const last = (stored || '').split('?')[0].split('/').pop();
  return last || fallback;
};

export const saveMedia = async (url, fileName) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blobUrl = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName || 'familychat-file';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
};
