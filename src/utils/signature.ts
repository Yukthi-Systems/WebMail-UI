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


/** Marks the signature block in the composer and in the sent email. */
export const SIGNATURE_ATTR = 'data-signature';

const declaresMargin = (element: Element) =>
  /(^|;)\s*margin(-top|-bottom)?\s*:/i.test(element.getAttribute('style') ?? '');

const addStyle = (element: Element, declaration: string) => {
  const own = element.getAttribute('style')?.trim().replace(/;$/, '');
  element.setAttribute('style', own ? `${own}; ${declaration}` : declaration);
};

/**
 * The signature as the composer inserts it, in its own block.
 *
 * The editor puts text in paragraphs (`<div>Name</div>` becomes
 * `<div><p>Name</p></div>`), and mail clients put a blank line around each
 * paragraph, so those are sent without margin (prepareSignatureForSending). The
 * signature's own paragraphs keep the margin they always had.
 */
export const wrapSignature = (html: string | undefined): string => {
  if (!html?.trim()) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.body.querySelectorAll('p').forEach((p) => {
    if (!declaresMargin(p)) addStyle(p, 'margin: 1em 0');
  });
  return `<div ${SIGNATURE_ATTR}="">${doc.body.innerHTML}</div>`;
};

/**
 * Before sending: the paragraphs the editor added in the signature get no
 * margin.
 */
export const prepareSignatureForSending = (html: string): string => {
  if (!html.includes(SIGNATURE_ATTR)) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let changed = false;
  doc.querySelectorAll(`[${SIGNATURE_ATTR}] p`).forEach((p) => {
    if (declaresMargin(p)) return;
    addStyle(p, 'margin: 0');
    changed = true;
  });
  return changed ? doc.body.innerHTML : html;
};
