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

import { describe, expect, it } from 'vitest';
import { isTnefAttachment, parseTnef, unpackTnefBase64 } from '../../src/utils/tnef';

// ─── A small TNEF writer, laid out as [MS-OXTNEF] describes ──────────────────

const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const utf16 = (text: string) => [...text].flatMap((c) => u16(c.charCodeAt(0)));
const padded = (bytes: number[]) => [...bytes, ...new Array((4 - (bytes.length % 4)) % 4).fill(0)];

const attribute = (level: number, id: number, data: number[]) => {
  const checksum = data.reduce((sum, b) => (sum + b) & 0xffff, 0);
  return [level, ...u32(id), ...u32(data.length), ...data, ...u16(checksum)];
};

const tnef = (...attributes: number[][]) =>
  new Uint8Array([...u32(0x223e9f78), ...u16(0x0001), ...attributes.flat()]);

// MAPI property block: an unrelated number, a named property, the long file name
// (Unicode) and the MIME tag (ANSI)
const mapiProps = (longName: string, mimeTag: string) => {
  const longNameBytes = [...utf16(longName), 0, 0];
  const mimeTagBytes = [...ascii(mimeTag), 0];
  return [
    ...u32(4),
    // PT_LONG 0x0E21 (attach number)
    ...u16(0x0003),
    ...u16(0x0e21),
    ...u32(7),
    // Named PT_STRING8 property with a name, skipped
    ...u16(0x001e),
    ...u16(0x8001),
    ...new Array(16).fill(0xab),
    ...u32(1),
    ...u32(4),
    ...padded(ascii('abcd')),
    ...u32(1),
    ...u32(3),
    ...padded(ascii('xy\0')),
    // PR_ATTACH_LONG_FILENAME, PT_UNICODE
    ...u16(0x001f),
    ...u16(0x3707),
    ...u32(1),
    ...u32(longNameBytes.length),
    ...padded(longNameBytes),
    // PR_ATTACH_MIME_TAG, PT_STRING8
    ...u16(0x001e),
    ...u16(0x370e),
    ...u32(1),
    ...u32(mimeTagBytes.length),
    ...padded(mimeTagBytes),
  ];
};

const PDF = ascii('%PDF-1.4 statement');
const PNG = [0x89, 0x50, 0x4e, 0x47, 1, 2, 3];

const winmail = tnef(
  // Message level: subject and the like, ignored
  attribute(1, 0x00018004, ascii('Statement\0')),
  // A PDF with a long name in its MAPI properties
  attribute(2, 0x00069002, new Array(14).fill(0)),
  attribute(2, 0x00018010, ascii('CREDIT~1.PDF\0')),
  attribute(2, 0x0006800f, PDF),
  attribute(2, 0x00069005, mapiProps('Credit Card Statement – Dec.pdf', 'application/pdf')),
  // An image with only its short name
  attribute(2, 0x00069002, new Array(14).fill(0)),
  attribute(2, 0x00018010, ascii('image001.png\0')),
  attribute(2, 0x0006800f, PNG)
);

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

describe('TNEF (winmail.dat)', () => {
  it('reads the files inside, with their long names', () => {
    const files = parseTnef(winmail);
    expect(files.map((f) => f.filename)).toEqual([
      'Credit Card Statement – Dec.pdf',
      'image001.png',
    ]);
    expect(files[0].mimeType).toBe('application/pdf');
    expect([...files[0].data]).toEqual(PDF);
    expect(files[1].mimeType).toBeUndefined();
    expect([...files[1].data]).toEqual(PNG);
  });

  it('keeps the short name when the MAPI properties cannot be read', () => {
    const files = parseTnef(
      tnef(
        attribute(2, 0x00069002, []),
        attribute(2, 0x00018010, ascii('REPORT.PDF\0')),
        attribute(2, 0x0006800f, PDF),
        attribute(2, 0x00069005, [...u32(1), ...u16(0x0999), ...u16(0x1234)])
      )
    );
    expect(files).toHaveLength(1);
    expect(files[0].filename).toBe('REPORT.PDF');
  });

  it('leaves out attachments without data', () => {
    const files = parseTnef(
      tnef(attribute(2, 0x00069002, []), attribute(2, 0x00018010, ascii('EMBED.MSG\0')))
    );
    expect(files).toEqual([]);
  });

  it('refuses data that is not TNEF or is cut off', () => {
    expect(() => parseTnef(new Uint8Array(PDF))).toThrow();
    expect(() => parseTnef(winmail.subarray(0, 40))).toThrow();
  });

  it('round-trips base64, and gives null when there is nothing to show', () => {
    const files = unpackTnefBase64(toBase64(winmail));
    expect(files?.map((f) => [f.filename, f.size])).toEqual([
      ['Credit Card Statement – Dec.pdf', PDF.length],
      ['image001.png', PNG.length],
    ]);
    expect(atob(files![0].content)).toBe('%PDF-1.4 statement');

    expect(unpackTnefBase64(toBase64(new Uint8Array(PDF)))).toBeNull();
    expect(unpackTnefBase64(toBase64(tnef()))).toBeNull();
    expect(unpackTnefBase64('not base64 !!')).toBeNull();
  });

  it('recognises winmail.dat by name or type', () => {
    expect(isTnefAttachment('winmail.dat', 'application/octet-stream')).toBe(true);
    expect(isTnefAttachment('WINMAIL.DAT', '')).toBe(true);
    expect(isTnefAttachment('x.dat', 'application/ms-tnef')).toBe(true);
    expect(isTnefAttachment('x.dat', 'application/vnd.ms-tnef')).toBe(true);
    expect(isTnefAttachment('data.dat', 'application/octet-stream')).toBe(false);
  });
});
