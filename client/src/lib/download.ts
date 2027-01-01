/** Saves a file that the server sent as base64. */
export function downloadFile(file: {
  filename: string;
  mimeType: string;
  content: string;
}) {
  const bytes = Uint8Array.from(atob(file.content), char => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  URL.revokeObjectURL(url);
}
