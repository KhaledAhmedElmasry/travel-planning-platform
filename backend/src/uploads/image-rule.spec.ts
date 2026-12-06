import { BadRequestException } from '@nestjs/common';
import { validateLogo } from '../airlines/airline-logo';
import { storeHotelPhotos } from '../hotels/hotel-photos';
import { UploadsService } from './uploads.service';

// source: GEN-08 (Mandatory row 92) "JPG or PNG format, up to 5 MB each ... Uploads outside
// these limits are rejected with an error". One check for every upload (airline logo, hotel
// photos, post and activity images): the declared type and the file bytes must both be JPG or
// PNG, and one message per upload kind = not in source (Q0, F-payments-1).

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const file = (
  buffer: Buffer,
  mimetype: string,
  size = buffer.length,
  originalname = 'a.png',
) => ({ buffer, mimetype, size, originalname }) as Express.Multer.File;

// The three upload paths, each returning the 400 message (or 'accepted').
const logo = (f: Express.Multer.File) => {
  try {
    validateLogo(f);
    return 'accepted';
  } catch (e) {
    return (e as BadRequestException).message;
  }
};
const photo = async (f: Express.Multer.File) => {
  // A rejected photo throws before anything is written to disk.
  const error = await storeHotelPhotos([f]).catch((e: unknown) => e);
  return error instanceof BadRequestException ? error.message : 'accepted';
};
const image = async (f: Express.Multer.File) => {
  const error = await new UploadsService()
    .storeImage(f)
    .catch((e: unknown) => e);
  return error instanceof BadRequestException ? error.message : 'accepted';
};

describe('one image rule for every upload (GEN-08)', () => {
  it.each([
    ['a PNG sent as a PDF', file(PNG, 'application/pdf')],
    ['a JPG sent as a PNG', file(JPG, 'image/png')],
    ['a PNG sent as a JPG', file(PNG, 'image/jpeg')],
  ])(
    '%s is refused by the logo, photo and image uploads alike',
    async (_, f) => {
      expect([logo(f), await photo(f), await image(f)]).toEqual([
        'The logo must be a JPG or PNG image of at most 5 MB.',
        'The photo "a.png" must be a JPG or PNG image of at most 5 MB.',
        'The image must be a JPG or PNG image of at most 5 MB.',
      ]);
    },
  );

  it.each([
    ['an empty file', file(Buffer.alloc(0), 'image/png')],
    ['a file of 5 MB + 1 byte', file(PNG, 'image/png', 5 * 1024 * 1024 + 1)],
    ['a GIF', file(Buffer.from('GIF89a'), 'image/gif')],
    [
      'a file starting FF D8 00 (not a JPG)',
      file(Buffer.from([0xff, 0xd8, 0, 0]), 'image/jpeg'),
    ],
    [
      'a file starting 89 50 4E 47 only (not a PNG)',
      file(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), 'image/png'),
    ],
  ])('%s gets the same message on every upload', async (_, f) => {
    expect([logo(f), await photo(f), await image(f)]).toEqual([
      'The logo must be a JPG or PNG image of at most 5 MB.',
      'The photo "a.png" must be a JPG or PNG image of at most 5 MB.',
      'The image must be a JPG or PNG image of at most 5 MB.',
    ]);
  });

  it('a PNG of exactly 5 MB is accepted as a logo', () => {
    expect(validateLogo(file(PNG, 'image/png', 5 * 1024 * 1024))).toBe('png');
  });

  it('a JPG sent as image/jpeg is accepted as a logo', () => {
    expect(validateLogo(file(JPG, 'image/jpeg'))).toBe('jpg');
  });
});
