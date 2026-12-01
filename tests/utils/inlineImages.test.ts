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
import {
  cleanDataImages,
  decodeBase64,
  normalizeBase64,
  parseImageDataUrl,
} from '../../src/utils/inlineImages';
import { formatComposedEmailData } from '../../src/utils/composedDataFormat';
import { processOutgoingHtml } from '../../src/utils/replyForwardHelper';
import type { ComposedEmailData } from '../../src/state/composer';

// A 1x1 PNG
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const pngUrl = (data: string) => `data:image/png;base64,${data}`;

// URL-safe alphabet: the same PNG with + and / swapped for - and _
const urlSafe = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_');

// What a logo pasted from Word or Outlook can look like: garbage that isn't base64
const BROKEN = 'data:image/jpeg;base64,%%%this is not an image%%%';
// Cut off one character after a full block: can't be decoded
const CUT_OFF = pngUrl(PNG.slice(0, 41));

describe('normalizeBase64', () => {
  it('keeps valid base64 as it is', () => {
    expect(normalizeBase64(PNG)).toBe(PNG);
  });

  it('removes %0D%0A, line breaks and spaces', () => {
    const messy = `${PNG.slice(0, 20)}%0D%0A${PNG.slice(20, 40)}\r\n  ${PNG.slice(40)}`;
    expect(normalizeBase64(messy)).toBe(PNG);
  });

  it('reads the URL-safe alphabet and adds missing padding', () => {
    const unpadded = urlSafe(PNG).replace(/=+$/, '');
    expect(normalizeBase64(unpadded)).toBe(PNG);
  });

  it('refuses data that is not base64 or was cut off', () => {
    expect(normalizeBase64('not base64!')).toBeNull();
    expect(normalizeBase64('abcde')).toBeNull();
    expect(normalizeBase64('%E0%A4%A')).toBeNull(); // bad % escape
    expect(normalizeBase64('')).toBeNull();
  });
});

describe('decodeBase64', () => {
  it('decodes, and returns null instead of throwing', () => {
    expect(decodeBase64(PNG)?.slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(decodeBase64('%%%')).toBeNull();
  });
});

describe('parseImageDataUrl', () => {
  it('reads a valid pasted image', () => {
    expect(parseImageDataUrl(pngUrl(PNG))).toEqual({ mimeType: 'image/png', data: PNG });
  });

  it('repairs %0D%0A, URL-safe base64 and a line break inside the data', () => {
    const withCrLf = pngUrl(`${PNG.slice(0, 30)}%0D%0A${PNG.slice(30)}`);
    const withNewline = pngUrl(`${PNG.slice(0, 30)}\n${PNG.slice(30)}`);
    for (const src of [withCrLf, withNewline, pngUrl(urlSafe(PNG))]) {
      expect(parseImageDataUrl(src)?.data).toBe(PNG);
    }
  });

  it('refuses broken and cut-off images', () => {
    expect(parseImageDataUrl(BROKEN)).toBeNull();
    expect(parseImageDataUrl(CUT_OFF)).toBeNull();
  });

  it('refuses data that decodes but is not the image type it claims', () => {
    expect(parseImageDataUrl(`data:image/jpeg;base64,${PNG}`)).toBeNull();
  });

  it('reads a URL-encoded SVG (not base64)', () => {
    const image = parseImageDataUrl('data:image/svg+xml,%3Csvg%20xmlns%3D%22x%22%2F%3E');
    expect(image?.mimeType).toBe('image/svg+xml');
    expect(atob(image!.data)).toBe('<svg xmlns="x"/>');
  });
});

describe('cleanDataImages (signature)', () => {
  it('leaves HTML without damaged images unchanged', () => {
    const html = `<p>Example</p><img src="${pngUrl(PNG)}"><img src="cid:logo">`;
    expect(cleanDataImages(html)).toEqual({ html, removed: 0 });
  });

  it('repairs what it can and removes the rest', () => {
    const html = `<p>Example</p><img src="${pngUrl(`${PNG.slice(0, 30)}%0D%0A${PNG.slice(30)}`)}"><img src="${BROKEN}"><img src="${CUT_OFF}">`;
    const result = cleanDataImages(html);
    expect(result.removed).toBe(2);
    expect(result.html).toBe(`<p>Example</p><img src="${pngUrl(PNG)}">`);
  });
});

const composed = (html: string): ComposedEmailData =>
  ({
    from: { name: 'Sender', address: 'sender@example.com' },
    to: [{ name: '', address: 'someone@example.com' }],
    cc: [],
    bcc: [],
    subject: 'Test',
    html,
    text: '',
    attachments: [],
    headers: {},
  }) as unknown as ComposedEmailData;

describe('sending with a damaged image in the body', () => {
  const body = `<p>Hello</p><img src="${pngUrl(PNG)}"><p>--</p><img src="${BROKEN}"><img src="${pngUrl(`${PNG.slice(0, 30)}\r\n${PNG.slice(30)}`)}">`;

  it('composer: keeps the good images, leaves out the bad one and reports it', () => {
    let reported = 0;
    const mail = formatComposedEmailData(composed(body), {
      onBrokenImages: (count) => (reported = count),
    });
    expect(reported).toBe(1);
    expect(mail.in_line_attachments.map((a) => a.data)).toEqual([PNG, PNG]);
    expect(mail.body_html).not.toContain('data:');
    expect(mail.body_html?.match(/src="cid:/g)).toHaveLength(2);
  });

  it('modal composer: the same', () => {
    const { html, inlineAttachments, removed } = processOutgoingHtml(body);
    expect(removed).toBe(1);
    expect(inlineAttachments.map((a) => a.data)).toEqual([PNG, PNG]);
    expect(html).not.toContain('data:');
  });

  it('reports nothing when every image is fine', () => {
    let called = false;
    formatComposedEmailData(composed(`<img src="${pngUrl(PNG)}">`), {
      onBrokenImages: () => (called = true),
    });
    expect(called).toBe(false);
  });
});
