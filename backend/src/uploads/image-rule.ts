import { BadRequestException } from '@nestjs/common';

// Area: Community & Cross-cutting
// GEN-08: the one image rule for every upload (airline logo, hotel photos, post and activity
// images): JPG or PNG, at most 5 MB. The declared type and the file's first bytes must both be
// JPG or PNG and agree, so a renamed file (a PDF called photo.png) is refused. One message per
// upload kind (Q0).

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Multer limits for one image field: one file, a hard cap of 20 MB (bigger -> 413 from multer).
// The cap is higher than 5 MB on purpose, so a 6 MB image gets the clear 400 message below.
export const IMAGE_UPLOAD_LIMITS = { files: 1, fileSize: 20 * 1024 * 1024 };

export type ImageType = 'jpg' | 'png';

// The part of Express.Multer.File the check reads (memory storage).
export interface ImageFile {
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const MIME_TYPES: Record<ImageType, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
};
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

// JPG starts with FF D8 FF, PNG with 89 50 4E 47 0D 0A 1A 0A.
function detectImageType(buffer: Buffer | undefined): ImageType | null {
  if (!buffer) return null;
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'jpg';
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'png';
  }
  return null;
}

// 400 "<subject> must be a JPG or PNG image of at most 5 MB." unless the file follows the rule.
// Returns the file extension. subject: e.g. 'The logo', 'The photo "a.png"', 'The image'.
export function checkImage(file: ImageFile, subject: string): ImageType {
  const type = detectImageType(file.buffer);
  // An empty file has no JPG/PNG bytes, so `!type` also refuses it.
  if (
    !type ||
    file.size > MAX_IMAGE_BYTES ||
    file.mimetype !== MIME_TYPES[type]
  ) {
    throw new BadRequestException(
      `${subject} must be a JPG or PNG image of at most 5 MB.`,
    );
  }
  return type;
}
