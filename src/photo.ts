import type { PhotoAsset } from './types';

function canvasBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Impossibile elaborare la fotografia'))),
      'image/webp',
      quality
    );
  });
}

async function renderScaled(
  bitmap: ImageBitmap,
  maxSide: number,
  quality: number
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas non disponibile');
  context.drawImage(bitmap, 0, 0, width, height);
  return { blob: await canvasBlob(canvas, quality), width, height };
}

export async function optimizePhoto(file: File, specimenId: string): Promise<PhotoAsset> {
  if (!file.type.startsWith('image/')) throw new Error('Seleziona un file immagine');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const [image, thumbnail] = await Promise.all([renderScaled(bitmap, 2400, 0.85), renderScaled(bitmap, 480, 0.78)]);
    return {
      id: crypto.randomUUID(),
      specimenId,
      image: image.blob,
      thumbnail: thumbnail.blob,
      mimeType: 'image/webp',
      width: image.width,
      height: image.height,
      createdAt: new Date().toISOString()
    };
  } finally {
    bitmap.close();
  }
}
