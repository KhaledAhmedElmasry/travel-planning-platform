import { randomUUID } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import { checkImage } from '../uploads/image-rule';
import type { NewHotelPhoto } from './hotels.service';

// Hotel photos (HTL-01) under the shared upload rule (GEN-08): JPG or PNG, at most 5 MB, at most 5
// per hotel, saved in backend/uploads/hotels/ and served by URL at /uploads/hotels/.

// The file as multer's memory storage provides it.
export interface HotelPhotoFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

// Photos are stored in backend/uploads/hotels (the server runs from backend/).
const UPLOAD_DIR = join(process.cwd(), 'uploads', 'hotels');

// Checks every file first, so a bad request writes nothing to disk.
export async function storeHotelPhotos(
  files: HotelPhotoFile[] = [],
): Promise<NewHotelPhoto[]> {
  const checked = files.map((file) => ({
    file,
    ext: checkImage(file, `The photo "${file.originalname}"`),
  }));

  await mkdir(UPLOAD_DIR, { recursive: true });
  const stored: NewHotelPhoto[] = [];
  for (const { file, ext } of checked) {
    const filename = `${randomUUID()}.${ext}`;
    await writeFile(join(UPLOAD_DIR, filename), file.buffer);
    stored.push({ url: `/uploads/hotels/${filename}`, filename });
  }
  return stored;
}

// Used to clean up when the service rejects the request after the files were written.
export async function deleteHotelPhotos(photos: NewHotelPhoto[]) {
  await Promise.all(
    photos.map((p) =>
      unlink(join(UPLOAD_DIR, p.filename)).catch(() => undefined),
    ),
  );
}
