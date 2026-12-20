const signatures = {
  jpeg: (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  webp: (b: Uint8Array) =>
    String.fromCharCode(...b.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...b.slice(8, 12)) === 'WEBP',
}
const heifBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'])

export async function validateImage(file: File): Promise<'standard' | 'heif'> {
  if (file.size > 25 * 1024 * 1024)
    throw new Error('That file is over 25 MB. Choose a smaller image.')
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  if (Object.values(signatures).some((test) => test(bytes))) return 'standard'
  if (String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp') {
    const brand = String.fromCharCode(...bytes.slice(8, 12))
    if (heifBrands.has(brand)) return 'heif'
  }
  throw new Error('Unsupported image. Use JPEG, PNG, WebP, or HEIC/HEIF.')
}

/** Convert HEIC locally so the rest of the editor works with a browser-friendly image. */
export async function prepareImage(file: File): Promise<Blob> {
  if ((await validateImage(file)) === 'standard') return file
  try {
    const { default: heic2any } = await import('heic2any')
    const result = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.95 })
    const converted = Array.isArray(result) ? result[0] : result
    if (!converted) throw new Error('Empty HEIC conversion')
    return converted
  } catch {
    throw new Error('Could not open this HEIC photo. Try exporting it as JPEG from your photo app.')
  }
}
