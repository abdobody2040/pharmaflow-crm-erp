/** Files the document register accepts, by the ending of their name. */
export const documentTypes: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
export const maxDocumentBytes = 10 * 1024 * 1024;
export const extensionOf = (fileName: string) =>
  fileName.split(".").pop()!.toLowerCase();
