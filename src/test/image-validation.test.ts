import { describe, expect, it } from 'vitest'
import { prepareImage, validateImage } from '../lib/validation/image'

const image = (name: string, bytes: number[]) =>
  new File([new Uint8Array(bytes)], name, { type: 'application/octet-stream' })

describe('image import validation', () => {
  it('accepts standard images without changing their blobs', async () => {
    const jpeg = image('photo.jpg', [0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(await validateImage(jpeg)).toBe('standard')
    expect(await prepareImage(jpeg)).toBe(jpeg)
  })

  it('recognizes HEIC/HEIF by file signature, not extension', async () => {
    for (const brand of ['heic', 'heix', 'mif1']) {
      const heif = image('photo.bin', [
        0,
        0,
        0,
        12,
        ...'ftyp'.split('').map((c) => c.charCodeAt(0)),
        ...brand.split('').map((c) => c.charCodeAt(0)),
      ])
      expect(await validateImage(heif)).toBe('heif')
    }
  })

  it('rejects a renamed file without a supported signature', async () => {
    await expect(
      validateImage(image('fake.heic', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])),
    ).rejects.toThrow('Unsupported image')
  })
})
