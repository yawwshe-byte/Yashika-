import type { EnhancementPreset, ImageAdjustments } from '../types';

export function getPresetAdjustments(preset: EnhancementPreset): ImageAdjustments {
  switch (preset) {
    case 'auto':
      return {
        preset: 'auto',
        contrast: 42,
        brightness: 10,
        sharpness: 38,
        threshold: 0,
        rotation: 0,
        invert: false,
      };
    case 'high_contrast':
      return {
        preset: 'high_contrast',
        contrast: 78,
        brightness: 18,
        sharpness: 55,
        threshold: 0,
        rotation: 0,
        invert: false,
      };
    case 'ink_only':
      return {
        preset: 'ink_only',
        contrast: 65,
        brightness: 22,
        sharpness: 60,
        threshold: 145,
        rotation: 0,
        invert: false,
      };
    case 'invert':
      return {
        preset: 'invert',
        contrast: 58,
        brightness: 8,
        sharpness: 45,
        threshold: 0,
        rotation: 0,
        invert: true,
      };
    case 'original':
    default:
      return {
        preset: 'original',
        contrast: 0,
        brightness: 0,
        sharpness: 0,
        threshold: 0,
        rotation: 0,
        invert: false,
      };
  }
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to load image for enhancement.'));
    img.src = src;
  });
}

function applyUnsharpMask(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number
) {
  if (amount <= 0) return;
  const strength = (amount / 100) * 1.15;
  const copy = new Uint8ClampedArray(data);
  const rowStride = width * 4;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * rowStride + x * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const blur =
          (copy[idx - rowStride + c] +
            copy[idx + rowStride + c] +
            copy[idx - 4 + c] +
            copy[idx + 4 + c]) *
          0.25;
        const sharpened = center + (center - blur) * strength;
        data[idx + c] = sharpened < 0 ? 0 : sharpened > 255 ? 255 : sharpened;
      }
    }
  }
}

export async function processImageForOcr(
  sourceSrc: string,
  adjustments: ImageAdjustments,
  maxDimension = 1800
): Promise<{ enhancedDataUrl: string; thumbnailDataUrl: string; width: number; height: number }> {
  const img = await loadImageElement(sourceSrc);

  const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight));
  const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
  const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

  const angle = ((adjustments.rotation % 360) + 360) % 360;
  const swapDims = angle === 90 || angle === 270;
  const canvasW = swapDims ? targetH : targetW;
  const canvasH = swapDims ? targetW : targetH;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasW, canvasH);

  ctx.save();
  ctx.translate(canvasW / 2, canvasH / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.drawImage(img, -targetW / 2, -targetH / 2, targetW, targetH);
  ctx.restore();

  if (
    adjustments.preset !== 'original' ||
    adjustments.contrast !== 0 ||
    adjustments.brightness !== 0 ||
    adjustments.sharpness !== 0 ||
    adjustments.threshold > 0 ||
    adjustments.invert
  ) {
    const imgData = ctx.getImageData(0, 0, canvasW, canvasH);
    const pixels = imgData.data;

    const contrastFactor =
      (259 * (adjustments.contrast * 1.4 + 255)) /
      (255 * (259 - adjustments.contrast * 1.4));
    const brightnessOffset = adjustments.brightness * 1.8;
    const useGrayscale =
      adjustments.preset === 'high_contrast' ||
      adjustments.preset === 'ink_only' ||
      adjustments.threshold > 0;

    for (let i = 0; i < pixels.length; i += 4) {
      let r = pixels[i];
      let g = pixels[i + 1];
      let b = pixels[i + 2];

      if (adjustments.invert) {
        r = 255 - r;
        g = 255 - g;
        b = 255 - b;
      }

      if (useGrayscale) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = g = b = lum;
      }

      r = contrastFactor * (r + brightnessOffset - 128) + 128;
      g = contrastFactor * (g + brightnessOffset - 128) + 128;
      b = contrastFactor * (b + brightnessOffset - 128) + 128;

      if (adjustments.threshold > 0) {
        const avg = (r + g + b) / 3;
        const val = avg < adjustments.threshold ? 16 : 255;
        r = g = b = val;
      }

      pixels[i] = r < 0 ? 0 : r > 255 ? 255 : r;
      pixels[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      pixels[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }

    if (adjustments.sharpness > 0) {
      applyUnsharpMask(pixels, canvasW, canvasH, adjustments.sharpness);
    }

    ctx.putImageData(imgData, 0, 0);
  }

  const enhancedDataUrl = canvas.toDataURL('image/jpeg', 0.92);

  // Create compressed thumbnail capped under ~140KB for Firestore multi-device sync
  const thumbMax = 520;
  const thumbScale = Math.min(1, thumbMax / Math.max(canvasW, canvasH));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round(canvasW * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(canvasH * thumbScale));
  const tCtx = thumbCanvas.getContext('2d');
  let thumbnailDataUrl = '';
  if (tCtx) {
    tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);
    if (thumbnailDataUrl.length > 160000) {
      thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.45);
    }
  }

  return {
    enhancedDataUrl,
    thumbnailDataUrl,
    width: canvasW,
    height: canvasH,
  };
}
