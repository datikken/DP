export type VoskLanguage = 'en' | 'ru';

export function downloadVoskModelArchive(
  language: VoskLanguage,
  archivePath: string,
  onProgress?: (received: number, total: number | null) => void
): Promise<string>;
