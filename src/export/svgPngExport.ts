export function safeDownloadName(raw: string): string {
  const clean = raw.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, '-').replace(/^[. ]+|[. ]+$/g, '');
  const suffix = /\.[a-z0-9]{1,8}$/i.exec(clean)?.[0] ?? '';
  const base = (suffix ? clean.slice(0, -suffix.length) : clean).replace(/[. ]+$/g, '') || 'rheolyra';
  const bounded = [...base].slice(0, 100).join('');
  return (/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(bounded) ? '_' : '') + bounded + suffix;
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeDownloadName(filename);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSvgString(svgContent: string, filename: string): void {
  const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, filename.endsWith('.svg') ? filename : `${filename}.svg`);
}

const MAX_PNG_DIMENSION = 8192;
const MAX_PNG_PIXELS = 16_000_000;

export function pngDimensions(width: number, height: number, requested: number): { width: number; height: number; scale: number } {
  if (![width, height, requested].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error('Las dimensiones o la escala del esquema son inválidas.');
  }
  const scale = Math.min(requested, MAX_PNG_DIMENSION / Math.max(width, height), Math.sqrt(MAX_PNG_PIXELS / width / height));
  const result = { width: Math.floor(width * scale), height: Math.floor(height * scale), scale };
  if (result.width < 1 || result.height < 1) throw new Error('El esquema es demasiado alargado para PNG. Descárgalo como SVG.');
  return result;
}

function fitSvgForPng(svgContent: string, requested: number) {
  const opening = /<svg\b[^>]*>/.exec(svgContent)?.[0];
  const width = Number(opening?.match(/\bwidth="([^"]+)"/)?.[1]);
  const height = Number(opening?.match(/\bheight="([^"]+)"/)?.[1]);
  const size = pngDimensions(width, height, requested);
  const adjusted = opening!.replace(/\bwidth="[^"]+"/, `width="${size.width}"`)
    .replace(/\bheight="[^"]+"/, `height="${size.height}"`);
  return { size, svg: svgContent.replace(opening!, adjusted) };
}

export async function svgStringToPngBlob(svgContent: string, scale = 2): Promise<Blob> {
  const { size, svg } = fitSvgForPng(svgContent, scale);
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('No se pudo rasterizar el esquema SVG a PNG.'));
      image.src = url;
    });

    const { width: w, height: h } = size;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexto 2D no disponible.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) reject(new Error('Error al codificar PNG.'));
        else resolve(blob);
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadPngFromSvg(svgContent: string, filename: string, scale = 2): Promise<number> {
  const blob = await svgStringToPngBlob(svgContent, scale);
  triggerDownload(blob, filename.endsWith('.png') ? filename : `${filename}.png`);
  return fitSvgForPng(svgContent, scale).size.scale;
}
