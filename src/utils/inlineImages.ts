/*
 * Copyright (C) 2026 Yukthi Systems Private Limited
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3
 * as published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * version 3 along with this program. If not, see
 * <https://www.gnu.org/licenses/>.
 */

/*
 * Images pasted into the editor (often a logo from Word or Outlook) arrive as
 * data: URLs, and some are damaged: %0D%0A or line breaks inside the data,
 * URL-safe base64, missing padding, or plain garbage. The browser can't show
 * the bad ones, so they are invisible, but decoding them with atob() used to
 * throw and stop the whole send. Here each one is repaired when possible and
 * reported as broken otherwise, so the caller can leave it out.
 */

/** Standard base64 with correct padding, or null when it can't be decoded. */
export const normalizeBase64 = (raw: string): string | null => {
  let s = raw;
  if (s.includes('%')) {
    try {
      s = decodeURIComponent(s);
    } catch {
      return null;
    }
  }
  s = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!s || !/^[A-Za-z0-9+/]+$/.test(s)) return null;
  // One leftover character can't hold a whole byte: the data was cut off
  if (s.length % 4 === 1) return null;
  return s + '='.repeat((4 - (s.length % 4)) % 4);
};

/** The decoded bytes, or null when the data can't be decoded (never throws). */
export const decodeBase64 = (raw: string): Uint8Array<ArrayBuffer> | null => {
  const clean = normalizeBase64(raw);
  if (!clean) return null;
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
};

// First bytes of each image type, to catch data that decodes but isn't the image
const MAGIC: Record<string, number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/jpg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/gif': [0x47, 0x49, 0x46, 0x38],
  'image/webp': [0x52, 0x49, 0x46, 0x46],
  'image/bmp': [0x42, 0x4d],
};

const hasImageHeader = (base64: string, mimeType: string): boolean => {
  const magic = MAGIC[mimeType];
  if (!magic) return true; // svg and others: nothing simple to check
  try {
    const head = atob(base64.slice(0, 16));
    return magic.every((byte, i) => head.charCodeAt(i) === byte);
  } catch {
    return false;
  }
};

export interface DataImage {
  mimeType: string;
  /** Clean, padded standard base64. */
  data: string;
}

/**
 * Reads an image data: URL. Returns null when it is broken, so it can't be
 * sent. Accepts base64 data and plain (URL-encoded) data, as in SVGs.
 */
export const parseImageDataUrl = (src: string): DataImage | null => {
  const match = /^data:([^,;]*)((?:;[^,;]*)*),([\s\S]*)$/i.exec(src.trim());
  if (!match) return null;
  const mimeType = (match[1] || 'image/png').trim().toLowerCase();
  const isBase64 = /;\s*base64\s*$/i.test(match[2]) || /;\s*base64\s*;/i.test(match[2]);

  let data: string | null;
  if (isBase64) {
    data = normalizeBase64(match[3]);
  } else {
    try {
      const bytes = new TextEncoder().encode(decodeURIComponent(match[3]));
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      data = btoa(binary);
    } catch {
      data = null;
    }
  }
  if (!data || !hasImageHeader(data, mimeType)) return null;
  return { mimeType, data };
};

const isDataSrc = (src: string | null): src is string => !!src && /^\s*data:/i.test(src);

/**
 * Calls onImage for each data: image in the document that can be read, and
 * removes the ones that can't. Returns how many were removed.
 */
export const forEachDataImage = (
  doc: Document,
  onImage: (img: HTMLImageElement, image: DataImage) => void
): number => {
  let removed = 0;
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src');
    if (!isDataSrc(src)) return;
    const image = parseImageDataUrl(src);
    if (image) {
      onImage(img, image);
    } else {
      img.remove();
      removed++;
    }
  });
  return removed;
};

/**
 * For HTML that is stored (a signature): rewrites each data: image in a clean
 * form and removes those that can't be read.
 */
export const cleanDataImages = (html: string): { html: string; removed: number } => {
  if (!html || !/data:/i.test(html)) return { html, removed: 0 };
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let changed = false;
  const removed = forEachDataImage(doc, (img, { mimeType, data }) => {
    const clean = `data:${mimeType};base64,${data}`;
    if (img.getAttribute('src') !== clean) {
      img.setAttribute('src', clean);
      changed = true;
    }
  });
  if (!removed && !changed) return { html, removed: 0 };
  return { html: doc.body.innerHTML, removed };
};

/** Message for the user when broken images were left out. */
export const brokenImagesMessage = (count: number, where = 'this email') =>
  `${count} damaged image${count === 1 ? ' was' : 's were'} removed from ${where} because ${
    count === 1 ? 'it' : 'they'
  } could not be read (often a logo pasted from Word or Outlook). Use the image button to add ${
    count === 1 ? 'it' : 'them'
  } again.`;
