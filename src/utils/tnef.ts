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

/**
 * Outlook's "Rich Text" mails carry their attachments inside one winmail.dat
 * file (TNEF, [MS-OXTNEF]). This reads the files out of it, so the viewer can
 * show the real attachments. The RTF body inside is not read.
 */

import { decodeBase64 } from './inlineImages';

const TNEF_SIGNATURE = 0x223e9f78;

// Attribute ids (type in the high word, id in the low word)
const ATT_ATTACH_REND_DATA = 0x00069002; // starts a new attachment
const ATT_ATTACH_TITLE = 0x00018010; // short (8.3) file name
const ATT_ATTACH_DATA = 0x0006800f; // the file's bytes
const ATT_ATTACHMENT = 0x00069005; // MAPI properties of the attachment

// MAPI properties of an attachment
const PR_ATTACH_LONG_FILENAME = 0x3707;
const PR_ATTACH_MIME_TAG = 0x370e;
const PR_DISPLAY_NAME = 0x3001;

// MAPI property types
const PT_STRING8 = 0x001e;
const PT_UNICODE = 0x001f;
const PT_BINARY = 0x0102;
const PT_OBJECT = 0x000d;
const MV_FLAG = 0x1000;
const FIXED_SIZE: Record<number, number> = {
  0x0002: 4, // PT_SHORT (padded)
  0x0003: 4, // PT_LONG
  0x0004: 4, // PT_FLOAT
  0x0005: 8, // PT_DOUBLE
  0x0006: 8, // PT_CURRENCY
  0x0007: 8, // PT_APPTIME
  0x000a: 4, // PT_ERROR
  0x000b: 4, // PT_BOOLEAN (padded)
  0x0014: 8, // PT_I8
  0x0040: 8, // PT_SYSTIME
  0x0048: 16, // PT_CLSID
};

export interface TnefFile {
  filename: string;
  /** From the attachment's MIME tag, if Outlook stored one. */
  mimeType?: string;
  data: Uint8Array;
}

/** Winmail.dat / application/ms-tnef. */
export const isTnefAttachment = (filename: string, mimeType: string) =>
  /^application\/(vnd\.)?ms-tnef$/i.test(mimeType) ||
  filename.trim().toLowerCase() === 'winmail.dat';

class Reader {
  private bytes: Uint8Array;
  private view: DataView;
  pos = 0;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get remaining() {
    return this.bytes.length - this.pos;
  }
  private need(n: number) {
    if (n < 0 || this.pos + n > this.bytes.length) throw new Error('TNEF data is truncated');
  }
  u8() {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }
  u16() {
    this.need(2);
    const value = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return value;
  }
  u32() {
    this.need(4);
    const value = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return value;
  }
  take(n: number) {
    this.need(n);
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  skip(n: number) {
    this.need(n);
    this.pos += n;
  }
}

const trimNulls = (text: string) => text.replace(/\0+$/, '').trim();
const decodeAnsi = (bytes: Uint8Array) => trimNulls(new TextDecoder('windows-1252').decode(bytes));
const decodeUnicode = (bytes: Uint8Array) => trimNulls(new TextDecoder('utf-16le').decode(bytes));
const pad4 = (n: number) => (4 - (n % 4)) % 4;

/** The string properties of an attachment's MAPI block that name the file. */
const readAttachmentProps = (bytes: Uint8Array) => {
  const props: { longName?: string; displayName?: string; mimeTag?: string } = {};
  const reader = new Reader(bytes);
  const count = reader.u32();

  for (let i = 0; i < count; i++) {
    const type = reader.u16();
    const id = reader.u16();
    if (id >= 0x8000) {
      // Named property: GUID, then a number or a name
      reader.skip(16);
      const kind = reader.u32();
      if (kind === 0) {
        reader.skip(4);
      } else {
        const length = reader.u32();
        reader.skip(length + pad4(length));
      }
    }

    const baseType = type & ~MV_FLAG;
    const fixedSize = FIXED_SIZE[baseType];
    if (fixedSize !== undefined) {
      const values = type & MV_FLAG ? reader.u32() : 1;
      reader.skip(values * fixedSize);
      continue;
    }
    if (![PT_STRING8, PT_UNICODE, PT_BINARY, PT_OBJECT].includes(baseType)) {
      throw new Error(`Unknown MAPI property type 0x${type.toString(16)}`);
    }

    // Variable size: a count of values, each with its length and padding
    const values = reader.u32();
    for (let v = 0; v < values; v++) {
      const length = reader.u32();
      const data = reader.take(length);
      reader.skip(pad4(length));
      if (v > 0 || (type & MV_FLAG) !== 0) continue;
      if (baseType !== PT_STRING8 && baseType !== PT_UNICODE) continue;
      const text = baseType === PT_UNICODE ? decodeUnicode(data) : decodeAnsi(data);
      if (id === PR_ATTACH_LONG_FILENAME) props.longName = text;
      else if (id === PR_DISPLAY_NAME) props.displayName = text;
      else if (id === PR_ATTACH_MIME_TAG) props.mimeTag = text;
    }
  }
  return props;
};

interface PendingFile {
  title?: string;
  longName?: string;
  displayName?: string;
  mimeTag?: string;
  data?: Uint8Array;
}

/**
 * The files inside a TNEF (winmail.dat) blob. Throws if it is not TNEF.
 * Attachments without data (e.g. embedded Outlook items) are left out.
 */
export const parseTnef = (bytes: Uint8Array): TnefFile[] => {
  const reader = new Reader(bytes);
  if (reader.u32() !== TNEF_SIGNATURE) throw new Error('Not a TNEF file');
  reader.u16(); // legacy key

  const pending: PendingFile[] = [];
  let current: PendingFile | null = null;

  // Level (1 byte), id, length, data, checksum (2 bytes)
  while (reader.remaining >= 11) {
    const level = reader.u8();
    const id = reader.u32();
    const length = reader.u32();
    const data = reader.take(length);
    reader.u16();

    if (level !== 2) continue; // message-level attribute (body, subject...)

    if (id === ATT_ATTACH_REND_DATA || !current) {
      current = {};
      pending.push(current);
      if (id === ATT_ATTACH_REND_DATA) continue;
    }
    if (id === ATT_ATTACH_TITLE) current.title = decodeAnsi(data);
    else if (id === ATT_ATTACH_DATA) current.data = data;
    else if (id === ATT_ATTACHMENT) {
      try {
        Object.assign(current, readAttachmentProps(data));
      } catch {
        // Only names are read from it: keep the short name
      }
    }
  }

  return pending
    .filter((file): file is PendingFile & { data: Uint8Array } => !!file.data)
    .map((file, index) => ({
      filename: file.longName || file.title || file.displayName || `attachment-${index + 1}`,
      mimeType: file.mimeTag || undefined,
      data: file.data,
    }));
};

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = '';
  // In chunks: String.fromCharCode can't take a whole large file at once
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

/**
 * The files inside winmail.dat, given and returned as base64. Null when it
 * can't be read or holds no files: then winmail.dat itself is shown.
 */
export const unpackTnefBase64 = (
  base64: string
): { filename: string; mimeType?: string; content: string; size: number }[] | null => {
  const bytes = decodeBase64(base64);
  if (!bytes) return null;
  try {
    const files = parseTnef(bytes);
    if (files.length === 0) return null;
    return files.map((file) => ({
      filename: file.filename,
      mimeType: file.mimeType,
      content: bytesToBase64(file.data),
      size: file.data.length,
    }));
  } catch (err) {
    console.warn('[TNEF] Could not read winmail.dat', err);
    return null;
  }
};
