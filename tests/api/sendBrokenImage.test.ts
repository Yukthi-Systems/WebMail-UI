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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment, ComposerRequest } from '../../src/api/composer';

const fetchWithAuth = vi.fn();
vi.mock('../../src/api/fetchWrapper.ts', () => ({ fetchWithAuth }));

const { sendMailV2 } = await import('../../src/api/composer');

// A 1x1 PNG
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const request = (
  in_line_attachments: Attachment[],
  attachments: Attachment[] = []
): ComposerRequest => ({
  from_id: { email: 'sender@example.com' },
  to: [{ email: 'recipient@example.com' }],
  cc: [],
  bcc: [],
  subject: 'Logo',
  body_html: '<p>Hello</p>',
  attachments,
  in_line_attachments,
  is_draft: false,
  draft_saved: false,
});

beforeEach(() => {
  fetchWithAuth.mockReset();
  fetchWithAuth.mockResolvedValue(new Response('{}', { status: 200 }));
});

describe('sendMailV2 with an inline image that cannot be decoded', () => {
  it('sends anyway, without that image (it used to throw from atob)', async () => {
    await sendMailV2(
      request([
        { filename: 'logo.png', mime_type: 'image/png', data: PNG, content_id: 'good' },
        { filename: 'bad.jpg', mime_type: 'image/jpeg', data: '%%%not base64', content_id: 'bad' },
      ])
    );
    expect(fetchWithAuth).toHaveBeenCalledTimes(1);
    const form = fetchWithAuth.mock.calls[0][1].body as FormData;
    const inline = form.getAll('in_line_attachments') as File[];
    expect(inline.map((f) => f.name)).toEqual(['good']);
  });

  it('decodes data with line breaks and URL-safe characters', async () => {
    const messy = `${PNG.slice(0, 30)}\r\n${PNG.slice(30)}`.replace(/\//g, '_');
    await sendMailV2(
      request([{ filename: 'logo.png', mime_type: 'image/png', data: messy, content_id: 'logo' }])
    );
    const form = fetchWithAuth.mock.calls[0][1].body as FormData;
    const file = form.get('in_line_attachments') as File;
    // jsdom's File has no arrayBuffer()
    const buffer = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(file);
    });
    expect(file.size).toBe(atob(PNG).length);
    expect(new Uint8Array(buffer).slice(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  });

  it('stops with a clear message when a file the user attached cannot be read', async () => {
    await expect(
      sendMailV2(request([], [{ filename: 'report.pdf', data: '%%%' }]))
    ).rejects.toThrow('The attachment "report.pdf" could not be read');
    expect(fetchWithAuth).not.toHaveBeenCalled();
  });
});
