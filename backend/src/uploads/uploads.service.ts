import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { copyFile, mkdir, unlink, writeFile } from 'fs/promises';
import { join } from 'path';
import { Types } from 'mongoose';
import { checkImage } from './image-rule';

// Area: Community & Cross-cutting
// Business logic and database access for: GEN-08
export interface StoredImage {
  id: string;
  url: string;
  storageKey: string;
}

@Injectable()
export class UploadsService {
  // GEN-08: the shared image rule (image-rule.ts), served at /uploads/images/.
  // The per-item limit (5 images) is checked by the module that owns the images.
  async storeImage(file: Express.Multer.File): Promise<StoredImage> {
    const extension = checkImage(file, 'The image');
    const storageKey = `${randomUUID()}.${extension}`;
    const directory = join(process.cwd(), 'uploads', 'images');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, storageKey), file.buffer);

    return {
      id: new Types.ObjectId().toHexString(),
      url: `/uploads/images/${storageKey}`,
      storageKey,
    };
  }

  // ITN-21: a clone is independent of the original, so it gets its own copy of every image file.
  async copyImage(storageKey: string): Promise<StoredImage> {
    const match = /^[\w-]+\.(png|jpg)$/.exec(storageKey);
    if (!match) throw new Error(`Invalid image storage key: ${storageKey}`);
    const directory = join(process.cwd(), 'uploads', 'images');
    const newKey = `${randomUUID()}.${match[1]}`;
    await copyFile(join(directory, storageKey), join(directory, newKey));
    return {
      id: new Types.ObjectId().toHexString(),
      url: `/uploads/images/${newKey}`,
      storageKey: newKey,
    };
  }

  async removeImage(storageKey: string): Promise<void> {
    try {
      await unlink(join(process.cwd(), 'uploads', 'images', storageKey));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  async removeImages(storageKeys: string[]): Promise<void> {
    await Promise.all(
      storageKeys.map((storageKey) => this.removeImage(storageKey)),
    );
  }
}
