import { LOGO_MAX_SIDE, LOGO_MIN_SIDE } from '../shared/logo';

/** Redraws the chosen picture as a small PNG. That also drops hidden details, such as where a photo was taken. */
export async function toLogo(file: File): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error('This picture could not be opened. Choose a PNG, JPEG or WebP file.');
  });
  const longest = Math.max(picture.width, picture.height);
  if (longest < LOGO_MIN_SIDE) throw new Error('This picture is too small. Choose one of at least 64 pixels.');
  const scale = Math.min(1, LOGO_MAX_SIDE / longest);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL('image/png').split(',')[1] ?? '';
}
