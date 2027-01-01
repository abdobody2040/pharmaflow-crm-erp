import { documentTypes } from "../../shared/documents";

const isZip = (file: Buffer) => file.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
const signatures: Record<string, (file: Buffer) => boolean> = {
  "image/png": file => file.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": file => file.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  "image/webp": file => file.toString("latin1", 0, 4) === "RIFF" && file.toString("latin1", 8, 12) === "WEBP",
  "application/pdf": file => file.toString("latin1", 0, 5) === "%PDF-",
  // Word and Excel files are zip archives.
  [documentTypes.docx!]: isZip,
  [documentTypes.xlsx!]: isZip,
  "video/mp4": file => file.toString("latin1", 4, 8) === "ftyp",
};
export const matchesType = (file: Buffer, mime: string) => signatures[mime]?.(file) ?? false;
