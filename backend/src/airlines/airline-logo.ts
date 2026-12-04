import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { join } from 'path';
import { IMAGE_UPLOAD_LIMITS, checkImage } from '../uploads/image-rule';

// Area: Airlines & Flight Inventory
// The airline logo (FLT-01) following the shared upload rule (GEN-08): JPG or PNG, at most 5 MB,
// one logo per airline. The file arrives with multipart/form-data in the "logo" field.
//
// Files are saved in backend/uploads/airlines/ (git-ignored) and the airline stores the public
// path /uploads/airlines/<file>, served by the static /uploads route in main.ts (GEN-08).

// Multer limits for the "logo" field: the shared image limits (GEN-08).
export const LOGO_UPLOAD_LIMITS = IMAGE_UPLOAD_LIMITS;

const LOGO_DIR = join(process.cwd(), 'uploads', 'airlines');
const LOGO_URL_PREFIX = '/uploads/airlines/';

// The part of Express.Multer.File this file uses (memory storage).
export interface UploadedLogo {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

// GEN-08: throws 400 unless the file follows the shared image rule. Returns the extension.
export function validateLogo(file: UploadedLogo): 'jpg' | 'png' {
  return checkImage(file, 'The logo');
}

// Saves a validated logo and returns its public path.
export async function saveLogo(
  file: UploadedLogo,
  extension: 'jpg' | 'png',
): Promise<string> {
  await fs.mkdir(LOGO_DIR, { recursive: true });
  const fileName = `${randomUUID()}.${extension}`;
  await fs.writeFile(join(LOGO_DIR, fileName), file.buffer);
  return `${LOGO_URL_PREFIX}${fileName}`;
}

// Deletes a logo saved by saveLogo (when it is replaced). Never fails the request.
export async function deleteLogo(logoUrl: string | null): Promise<void> {
  if (!logoUrl || !logoUrl.startsWith(LOGO_URL_PREFIX)) return;
  const fileName = logoUrl.slice(LOGO_URL_PREFIX.length);
  if (fileName.includes('/') || fileName.includes('\\')) return;
  await fs.unlink(join(LOGO_DIR, fileName)).catch(() => undefined);
}
