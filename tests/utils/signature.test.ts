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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';

const fetchWithAuth = vi.fn();
vi.mock('../../src/api/fetchWrapper.ts', () => ({ fetchWithAuth }));

const { createEditorExtensions } = await import('../../src/components/composer/contentEditor');
const { sendMailV2 } = await import('../../src/api/composer');
const { wrapSignature, prepareSignatureForSending, SIGNATURE_ATTR } = await import(
  '../../src/utils/signature'
);

// jsdom has no ClipboardEvent; the editor creates one when pasting
(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {
  clipboardData = null;
};

// A signature written in HTML: a layout table with inline styles, no borders of its own
const SIGNATURE = `<table cellpadding="0" cellspacing="0" border="0" style="font-family: Arial, sans-serif; color: #333333; max-width: 480px;">
  <tr>
    <td style="padding-right: 18px; border-right: 3px solid #2563eb;">
      <div style="font-size: 20px; font-weight: bold; color: #111827;">Example Name</div>
      <div style="font-size: 12px; color: #6b7280; margin-top: 5px;">Job Title</div>
    </td>
    <td style="padding-left: 18px; vertical-align: middle;">
      <div style="font-size: 12px; line-height: 1.9; color: #4b5563;">
        <div><strong>Email:</strong> <a href="mailto:name@example.com" style="color: #2563eb; text-decoration: none;">name@example.com</a></div>
        <div><strong>Website:</strong> <a href="https://example.com" style="color: #2563eb; text-decoration: none;">example.com</a></div>
      </div>
    </td>
  </tr>
  <tr>
    <td colspan="2" style="padding-top: 14px;">
      <div style="border-top: 1px solid #e5e7eb; padding-top: 10px; font-size: 10px; color: #9ca3af;">Tagline text.</div>
    </td>
  </tr>
</table>`;

// Text-only layout table, no border anywhere: used to gain a grid when sent
const PLAIN_LAYOUT = `<table><tr><td style="padding: 4px">Example Name</td><td style="padding: 4px">Job Title</td></tr></table>`;

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

/** What the composer holds after loading the body: html, and the shown DOM. */
const loadInComposer = (signature: string) => {
  editor = new Editor({
    extensions: createEditorExtensions(),
    content: `<p><br><br></p>${wrapSignature(signature)}`,
  });
  return { html: editor.getHTML(), dom: editor.view.dom as HTMLElement };
};

const send = async (bodyHtml: string) => {
  fetchWithAuth.mockReset();
  fetchWithAuth.mockResolvedValue(new Response('{}', { status: 200 }));
  await sendMailV2({
    from_id: { email: 'sender@example.com' },
    to: [{ email: 'recipient@example.com' }],
    cc: [],
    bcc: [],
    subject: 'Signature',
    body_html: bodyHtml,
    attachments: [],
    in_line_attachments: [],
    is_draft: false,
    draft_saved: false,
  });
  const form = fetchWithAuth.mock.calls[0][1].body as FormData;
  const html = JSON.parse(form.get('data') as string).body_html as string;
  return new DOMParser().parseFromString(html, 'text/html');
};

describe('signature in the composer', () => {
  it('stays in its own block, with its styles', () => {
    const { html } = loadInComposer(SIGNATURE);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const block = doc.querySelector(`[${SIGNATURE_ATTR}]`);
    expect(block?.querySelector('table')?.getAttribute('style')).toContain('max-width: 480px');
    expect(block?.querySelector('td')?.getAttribute('style')).toContain(
      'border-right: 3px solid #2563eb'
    );
    // Link colors used to be dropped
    expect(block?.querySelector('a')?.getAttribute('style')).toContain('color: #2563eb');
  });

  it('shows the table with its own style and spacing while editing', () => {
    const { dom } = loadInComposer(SIGNATURE);
    const table = dom.querySelector(`[${SIGNATURE_ATTR}] table`) as HTMLTableElement;
    expect(table.style.fontFamily).toContain('Arial');
    expect(table.style.maxWidth).toBe('480px');
    expect(table.getAttribute('cellpadding')).toBe('0');
    expect(table.getAttribute('cellspacing')).toBe('0');
  });

  it('keeps <font> colors', () => {
    const { html } = loadInComposer('<p><font color="#ff0000" face="Arial">Example</font></p>');
    expect(html).toContain('color: #ff0000');
    expect(html).toContain('font-family: Arial');
  });

  it('keeps a table made in the editor looking as before (no style of its own)', () => {
    editor = new Editor({
      extensions: createEditorExtensions(),
      content: '<p>x</p>',
    });
    editor.commands.insertTable({ rows: 2, cols: 2 });
    const table = editor.view.dom.querySelector('table') as HTMLTableElement;
    expect(table.style.minWidth).toBe('200px');
    expect(editor.getHTML()).toContain('border: 1px solid #ddd');
  });
});

describe('signature when sent', () => {
  it('gets no borders added, even a plain layout table', async () => {
    const { html } = loadInComposer(PLAIN_LAYOUT);
    const doc = await send(html);
    doc.querySelectorAll(`[${SIGNATURE_ATTR}] td`).forEach((cell) => {
      expect(cell.getAttribute('style')).not.toContain('border');
    });
  });

  it('a table outside the signature still gets them (pasted Excel tables)', async () => {
    const doc = await send(`<table><tr><td>a</td><td>b</td></tr></table>`);
    expect(doc.querySelector('td')?.getAttribute('style')).toContain('border: 1px solid #ddd');
  });

  it('sends the paragraphs the editor added without a blank line around them', async () => {
    const { html } = loadInComposer(SIGNATURE);
    const doc = await send(html);
    const paragraphs = Array.from(doc.querySelectorAll(`[${SIGNATURE_ATTR}] p`));
    expect(paragraphs.length).toBeGreaterThan(0);
    paragraphs.forEach((p) => expect(p.getAttribute('style')).toContain('margin: 0'));
  });

  it('spaces the lines as the signature editor shows them (no blank line between)', async () => {
    const { html } = loadInComposer('<p>Regards,</p><p>Example Name</p>');
    const doc = await send(html);
    const paragraphs = Array.from(doc.querySelectorAll(`[${SIGNATURE_ATTR}] p`));
    expect(paragraphs).toHaveLength(2);
    paragraphs.forEach((p) => expect(p.getAttribute('style')).toBe('margin: 0'));
  });

  it('keeps a margin the signature sets itself', async () => {
    const { html } = loadInComposer('<p style="margin: 12px 0">Example Name</p>');
    const doc = await send(html);
    expect(doc.querySelector(`[${SIGNATURE_ATTR}] p`)?.getAttribute('style')).toContain(
      'margin: 12px 0'
    );
  });

  it('keeps an empty line as an empty line', async () => {
    const { html } = loadInComposer('<p>Example Name</p><p></p><p>Bangalore</p>');
    const doc = await send(html);
    const paragraphs = Array.from(doc.querySelectorAll(`[${SIGNATURE_ATTR}] p`));
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[1].innerHTML).toBe('<br>');
  });
});

describe('wrapSignature / prepareSignatureForSending', () => {
  it('wraps nothing when there is no signature', () => {
    expect(wrapSignature('')).toBe('');
    expect(wrapSignature(undefined)).toBe('');
  });

  it('leaves html without a signature as it is', () => {
    const html = '<p>Hello</p>';
    expect(prepareSignatureForSending(html)).toBe(html);
  });
});
