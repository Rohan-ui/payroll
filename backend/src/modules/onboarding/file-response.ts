import { StreamableFile } from '@nestjs/common';

/** Previews are shown in the app (inline); a file is saved (attachment) only when a download is asked for with ?download=1. */
export function fileResponse(bytes: Buffer, type: string, filename: string, download?: string) {
  const disposition = download === '1' || download === 'true' ? 'attachment' : 'inline';
  return new StreamableFile(bytes, { type, disposition: `${disposition}; filename*=UTF-8''${encodeURIComponent(filename)}` });
}

/** A task file: PDFs and images may open in the browser; archives and Office files are always saved. */
export function briefResponse(file: { bytes: Buffer; contentType: string; filename: string }, download?: string) {
  const inline = file.contentType === 'application/pdf' || file.contentType.startsWith('image/');
  return fileResponse(file.bytes, file.contentType, file.filename, inline ? download : '1');
}
