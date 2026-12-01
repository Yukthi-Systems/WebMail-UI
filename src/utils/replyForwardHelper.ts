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

// src/utils/composerUtils.ts   (or replyForwardHelper.ts)
// Fixed version – prevents duplicate headers like Date, MIME-Version, Subject, etc.

import { decodeWords } from 'postal-mime';
import { splitAddressList } from './emailUtils';
import { forEachDataImage } from './inlineImages';

// ────────────────────────────────────────────────
// ────────────────────────────────────────────────

export type EmailPriority = 'normal' | 'high' | 'low';

export type EmailHeaders = Record<string, string | string[] | undefined>;

export type Address = {
  name: string;
  address: string;
};

// Attachment payload shape shared by conversion (from postal-mime) and the
// locally-built inline-image attachments — fields are optional because each
// producer only ever fills in a subset of them.
export interface EmailAttachmentPayload {
  filename?: string;
  data?: string;
  mime_type?: string;
  size?: number;
  disposition?: string;
  content_id?: string | null;
  cid?: string;
  headers?: Record<string, string>;
}

// Raw attachment as handed to us by postal-mime (or something shaped like it).
interface RawAttachmentInput {
  content?:
    | ArrayBuffer
    | Uint8Array
    | string
    | { toString(encoding?: string): string; length: number };
  filename?: string | null;
  mimeType?: string;
  contentType?: string;
  disposition?: string | null;
  contentId?: string;
  cid?: string;
  headers?: Record<string, string>;
}

// ────────────────────────────────────────────────
// ────────────────────────────────────────────────

export const generateMessageId = (domain: string = 'webmail.local'): string => {
  const random = Math.random().toString(36).substring(2, 15);
  const timestamp = Date.now().toString(36);
  return `<${timestamp}.${random}@${domain}>`;
};

export const generateUniqueId = (): string => {
  return Date.now().toString(36) + Math.random().toString(36).substring(2);
};

/**
 * Ensures "Re: " prefix is added exactly once at the beginning of the subject.
 * Strips any pre-existing variations (e.g., "Re:", "RE:", "re:", "Re: Re:", "Re[2]:", "Re(2):")
 * to prevent duplicate prefixes when replying multiple times.
 */
export const formatReplySubject = (rawSubject: string | undefined): string => {
  if (!rawSubject) return 'Re: ';
  const decoded = decodeWords(rawSubject).trim();
  if (!decoded) return 'Re: ';

  // Match and strip any leading series of re/re[#]/re(#) prefixes
  const cleaned = decoded.replace(/^(?:\s*(?:re|re\[\d+\]|re\(\d+\))\s*:\s*)+/gi, '').trim();

  return `Re: ${cleaned}`;
};

/**
 * Ensures "Fwd: " prefix is added exactly once at the beginning of the subject.
 * Strips any pre-existing variations (e.g., "Fwd:", "FWD:", "Fw:", "FW:", "Fwd: Fwd:")
 * to prevent duplicate prefixes when forwarding multiple times.
 */
export const formatForwardSubject = (rawSubject: string | undefined): string => {
  if (!rawSubject) return 'Fwd: ';
  const decoded = decodeWords(rawSubject).trim();
  if (!decoded) return 'Fwd: ';

  // Match and strip any leading series of fwd/fw/fwd[#]/fw[#] prefixes
  const cleaned = decoded
    .replace(/^(?:\s*(?:fwd|fw|fwd\[\d+\]|fw\[\d+\]|fwd\(\d+\)|fw\(\d+\))\s*:\s*)+/gi, '')
    .trim();

  return `Fwd: ${cleaned}`;
};

// ────────────────────────────────────────────────
// Address & Header Parsing
// ────────────────────────────────────────────────

export const parseEmailAddresses = (emailString: string | undefined): Address[] => {
  if (!emailString) return [];

  try {
    // Unfold RFC 2822 header folding (\r\n followed by whitespace → single space)
    const unfolded = emailString.replace(/\r?\n[\t ]+/g, ' ');

    return splitAddressList(unfolded).flatMap((part) => {
      const trimmed = part.trim();
      if (!trimmed) return [];

      // Standard format: "Display Name" <email> or Display Name <email>
      const angleMatch = trimmed.match(/^(?:"?([^"]*)"?\s*)?<([^>]+)>$/);
      if (angleMatch) {
        return [{ name: angleMatch[1]?.trim() || '', address: angleMatch[2].trim() }];
      }

      // RFC 2822 old-style: email@domain (Comment)
      const oldStyleMatch = trimmed.match(/^([^\s(,]+@[^\s(,]+)\s*(?:\(.*\))?$/);
      if (oldStyleMatch) {
        return [{ name: '', address: oldStyleMatch[1].trim() }];
      }

      // Malformed header — no extractable email address found.
      // Keep the raw string as `address` so the chip remains visible in the composer
      // and the send validation can surface an actionable error to the user.
      return [{ name: trimmed, address: '' }];
    });
  } catch (err) {
    console.error('Failed to parse email addresses:', err);
    return [];
  }
};

// ────────────────────────────────────────────────
// Reply / Reply All recipients
// ────────────────────────────────────────────────

const addressKey = (a: Address) => a.address.trim().toLowerCase();

type ReplySource = {
  from?: string;
  replyTo?: string;
  to?: string;
  cc?: string;
  /** Address of the logged-in user. */
  me: string;
};

/**
 *
 * - Reply: Reply-To, else the sender. On your own sent message: its recipients.
 * - Reply All: the same plus original To in To, original Cc in Cc. Your own
 *   address is never included, case-insensitively, and nobody appears twice.
 */
export const buildReplyRecipients = (
  mode: 'reply' | 'replyAll',
  { from, replyTo, to, cc, me }: ReplySource
): { to: Address[]; cc: Address[] } => {
  const myKey = me.trim().toLowerCase();
  const isMe = (a: Address) => !!myKey && addressKey(a) === myKey;

  const fromList = parseEmailAddresses(from).slice(0, 1);
  const replyToList = parseEmailAddresses(replyTo);
  const toList = parseEmailAddresses(to);
  const ccList = parseEmailAddresses(cc);
  const sentByMe = fromList.some(isMe);

  const seen = new Set<string>();
  // Drops me and repeats; malformed entries (no address) are kept for the send check
  const unique = (list: Address[]) =>
    list.filter((a) => {
      if (isMe(a)) return false;
      const key = addressKey(a) || `raw:${a.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  // Replying to a message you sent continues the conversation with its recipients
  const primary = sentByMe ? [] : replyToList.length > 0 ? replyToList : fromList;

  if (mode === 'reply') {
    const replyTo = unique(sentByMe ? toList : primary);
    // A message only to yourself: reply to yourself
    return { to: replyTo.length > 0 ? replyTo : fromList, cc: [] };
  }

  let toOut = unique([...primary, ...toList]);
  let ccOut = unique(ccList);
  if (toOut.length === 0) {
    toOut = ccOut;
    ccOut = [];
  }
  return { to: toOut.length > 0 ? toOut : fromList, cc: ccOut };
};

export const extractHeadersFromRawEmail = (rawEmail: string): EmailHeaders => {
  const headers: EmailHeaders = {};
  if (!rawEmail) return headers;

  try {
    const lines = rawEmail.split(/\r?\n/);
    let currentHeader = '';
    let headerValue = '';

    for (const line of lines) {
      if (line.trim() === '') {
        // End of headers
        if (currentHeader && headerValue) {
          headers[currentHeader] = decodeWords(headerValue.trim());
        }
        break;
      }

      if (line.startsWith(' ') || line.startsWith('\t')) {
        // Folded continuation line
        headerValue += ' ' + line.trim();
      } else {
        // New header line
        if (currentHeader && headerValue) {
          headers[currentHeader] = decodeWords(headerValue.trim());
        }

        const colonIndex = line.indexOf(':');
        if (colonIndex > 0) {
          currentHeader = line.substring(0, colonIndex).trim();
          headerValue = line.substring(colonIndex + 1).trim();
        }
      }
    }

    // Last header
    if (currentHeader && headerValue) {
      headers[currentHeader] = decodeWords(headerValue.trim());
    }

    // Normalize header keys to Title-Case
    const normalized: EmailHeaders = {};
    Object.keys(headers).forEach((key) => {
      const normalizedKey = key
        .split('-')
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
        .join('-');
      normalized[normalizedKey] = headers[key];
    });

    return normalized;
  } catch (err) {
    console.error('Header extraction failed:', err);
    return {};
  }
};

// ────────────────────────────────────────────────
// Build safe reply/forward headers – NO protected fields!
// ────────────────────────────────────────────────

export const buildReplyHeaders = (
  originalHeaders: EmailHeaders,
  newMessageId: string,
  mode: 'reply' | 'replyAll' | 'forward' | 'new' | 'draft' | 'editAsNew',
  userReplyTo?: string // Add this parameter
): EmailHeaders => {
  const headers: EmailHeaders = {};

  const msgId =
    originalHeaders['Message-Id'] || originalHeaders['Message-ID'] || originalHeaders['message-id'];

  if (mode === 'reply' || mode === 'replyAll') {
    headers['Message-ID'] = newMessageId;

    if (msgId) {
      headers['In-Reply-To'] = msgId as string;

      let refs = (originalHeaders['References'] || originalHeaders['references'] || '') as string;
      if (refs && !refs.includes(msgId as string)) {
        refs += ` ${msgId}`;
      } else if (!refs) {
        refs = msgId as string;
      }
      headers['References'] = refs;
    }

    ['Content-Language', 'Thread-Index', 'Thread-Topic'].forEach((h) => {
      if (originalHeaders[h]) headers[h] = originalHeaders[h];
    });
  } else if (mode === 'forward') {
    headers['Message-ID'] = newMessageId;
    if (msgId) {
      headers['X-Forwarded-Message-Id'] = msgId as string;
    }
    if (originalHeaders['Content-Language']) {
      headers['Content-Language'] = originalHeaders['Content-Language'];
    }
  } else if (mode === 'new') {
    headers['Message-ID'] = newMessageId;
  } else if (mode === 'draft') {
    Object.keys(originalHeaders).forEach((key) => {
      const lower = key.toLowerCase();
      if (
        !lower.startsWith('received') &&
        !lower.startsWith('x-ms-exchange') &&
        !lower.startsWith('x-microsoft') &&
        !lower.startsWith('arc-') &&
        !['from', 'to', 'cc', 'bcc', 'subject', 'date', 'mime-version', 'content-type'].includes(
          lower
        )
      ) {
        headers[key] = originalHeaders[key];
      }
    });
    if (!headers['Message-ID']) {
      headers['Message-ID'] = newMessageId;
    }
  }

  // Add user's Reply-To preference if provided (for new emails, not replies)
  if (userReplyTo && mode !== 'draft') {
    headers['Reply-To'] = userReplyTo;
  }

  return headers;
};
// ────────────────────────────────────────────────
// Attachments conversion (unchanged)
// ────────────────────────────────────────────────

export const convertPostalMimeAttachments = (
  postalMimeAttachments: RawAttachmentInput[]
): EmailAttachmentPayload[] => {
  if (!postalMimeAttachments || !Array.isArray(postalMimeAttachments)) return [];

  return postalMimeAttachments
    .map((att) => {
      try {
        let data = '';
        let size = 0;
        const content = att.content;

        if (content instanceof ArrayBuffer) {
          const bytes = new Uint8Array(content);
          size = bytes.length;
          let binary = '';
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          data = btoa(binary);
        } else if (content instanceof Uint8Array) {
          size = content.length;
          let binary = '';
          for (let i = 0; i < content.length; i++) {
            binary += String.fromCharCode(content[i]);
          }
          data = btoa(binary);
        } else if (typeof content === 'string') {
          data = content;
          size = content.length;
        } else if (content && 'toString' in content) {
          data = content.toString('base64');
          size = content.length;
        }

        return {
          filename: att.filename || 'attachment',
          data,
          mime_type: att.mimeType || att.contentType || 'application/octet-stream',
          size,
          disposition: att.disposition || 'attachment',
          content_id: att.contentId || att.headers?.['content-id'] || null,
          ...(att.cid && { cid: att.cid }),
          ...(att.headers && { headers: att.headers }),
        };
      } catch (err) {
        console.error('Attachment conversion error:', err, att);
        return null;
      }
    })
    .filter((att): att is NonNullable<typeof att> => att !== null);
};

// ────────────────────────────────────────────────
// Inline image handling – incoming & outgoing
// ────────────────────────────────────────────────

export const processIncomingHtml = (html: string, allAttachments: EmailAttachmentPayload[]) => {
  if (!html) return { html: '', regularAttachments: allAttachments || [] };

  const attachmentMap = new Map<string, EmailAttachmentPayload>();
  allAttachments.forEach((att) => {
    const cid = att.content_id?.replace(/^<|>$/g, '') || null;
    if (cid) attachmentMap.set(cid, att);
  });

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const images = doc.querySelectorAll('img');

  const usedCids = new Set<string>();

  images.forEach((img) => {
    const src = img.getAttribute('src');
    if (src?.startsWith('cid:')) {
      const cid = src.replace('cid:', '');
      const att = attachmentMap.get(cid);
      if (att?.data) {
        img.setAttribute('src', `data:${att.mime_type};base64,${att.data}`);
        usedCids.add(cid);
      }
    }
  });

  const regularAttachments = allAttachments.filter((att) => {
    const cid = att.content_id?.replace(/^<|>$/g, '') || null;
    return !cid || !usedCids.has(cid);
  });

  return {
    html: doc.body.innerHTML,
    regularAttachments,
  };
};

const PLAIN_TEXT_BLOCK_TAGS = new Set([
  'p',
  'div',
  'tr',
  'table',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'section',
  'article',
]);

// Plain-text alternative for outgoing mail; quoted (<blockquote>) lines get a "> " prefix
export const htmlToPlainText = (html: string): string => {
  if (!html) return '';

  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style, script, title').forEach((el) => el.remove());

  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent || '').replace(/\s+/g, ' ');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = (node as Element).tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (tag === 'pre') return `\n${node.textContent || ''}\n`;

    const inner = Array.from(node.childNodes).map(walk).join('');
    if (tag === 'blockquote') {
      const quoted = inner
        .trim()
        .replace(/\n(\s*\n){2,}/g, '\n\n')
        .split('\n')
        .map((line) => (line.trim() ? `> ${line.trim()}` : '>'))
        .join('\n');
      return `\n${quoted}\n`;
    }
    if (tag === 'li') return `\n- ${inner.trim()}\n`;
    if (tag === 'td' || tag === 'th') return `${inner.trim()}\t`;
    if (PLAIN_TEXT_BLOCK_TAGS.has(tag)) return `\n${inner}\n`;
    return inner;
  };

  return walk(doc.body)
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

/**
 * Moves the data: images out of the HTML into inline attachments (cid:).
 * Damaged images are left out (see utils/inlineImages); `removed` counts them.
 */
export const processOutgoingHtml = (htmlContent: string) => {
  if (!htmlContent) return { html: '', inlineAttachments: [], removed: 0 };

  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlContent, 'text/html');
  const inlineAttachments: EmailAttachmentPayload[] = [];

  const removed = forEachDataImage(doc, (img, { mimeType, data }) => {
    const uniqueId = generateUniqueId();
    const extension = mimeType.split('/')[1]?.split('+')[0] || 'png';

    inlineAttachments.push({
      data,
      mime_type: mimeType,
      content_id: uniqueId,
      filename: `embedded-${uniqueId}.${extension}`,
    });

    img.setAttribute('src', `cid:${uniqueId}`);
  });

  return {
    html: doc.body.innerHTML,
    inlineAttachments,
    removed,
  };
};

// ────────────────────────────────────────────────
// Clean protected headers – VERY IMPORTANT
// ────────────────────────────────────────────────

const PROTECTED_HEADERS = [
  'from',
  'sender',
  'reply-to',
  'to',
  'cc',
  'bcc',
  'subject',
  'date',
  'message-id',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
];

const cleanProtectedHeaders = (headers: EmailHeaders): EmailHeaders => {
  const cleaned = { ...headers };
  Object.keys(cleaned).forEach((key) => {
    if (PROTECTED_HEADERS.includes(key.toLowerCase())) {
      delete cleaned[key];
    }
  });
  return cleaned;
};

// const cleanProtectedHeaders = (headers: EmailHeaders): EmailHeaders => {
//   const cleaned = { ...headers };

//   // Only remove if they exist — let backend add if missing
//   // But do NOT force them from frontend

//   // Aggressive removal (current — safest)
//   PROTECTED_HEADERS.forEach((protectedKey) => {
//     const lower = protectedKey.toLowerCase();
//     Object.keys(cleaned).forEach((k) => {
//       if (k.toLowerCase() === lower) {
//         delete cleaned[k];
//       }
//     });
//   });

//   // Alternative softer version — only remove duplicates, keep one if present
//   // (but most people prefer the aggressive one above)

//   return cleaned;
// };

// ────────────────────────────────────────────────
// Format payload for backend – now with header cleaning
// ────────────────────────────────────────────────

// Composer output as handed to formatComposedEmailData — the composer/draft/
// reply-tab call sites don't all share one concrete type, so this captures
// only the fields actually read here, all optional to fit every caller.
interface ComposedEmailInput {
  html?: string;
  text?: string;
  subject?: string;
  to?: Array<{ name?: string; address?: string }>;
  cc?: Array<{ name?: string; address?: string }>;
  bcc?: Array<{ name?: string; address?: string }>;
  attachments?: unknown[];
  headers?: EmailHeaders;
  from_id?: { email?: string; name?: string };
  messageId?: string;
}

export const formatComposedEmailData = (
  data: ComposedEmailInput,
  options: {
    folder_path: string;
    priority: EmailPriority;
    isDraft: boolean;
    readReceipt?: boolean;
    /** Damaged images were left out of the email; tell the user */
    onBrokenImages?: (count: number) => void;
  }
) => {
  const { folder_path, isDraft } = options;

  const {
    html: processedHtml,
    inlineAttachments,
    removed,
  } = processOutgoingHtml(data.html || '');
  if (removed > 0) options.onBrokenImages?.(removed);

  const to = Array.isArray(data.to)
    ? data.to.map((a) => ({ name: a.name || '', email: a.address || '' }))
    : [];

  const cc = Array.isArray(data.cc)
    ? data.cc.map((a) => ({ name: a.name || '', email: a.address || '' }))
    : [];

  const bcc = Array.isArray(data.bcc)
    ? data.bcc.map((a) => ({ name: a.name || '', email: a.address || '' }))
    : [];

  let headers = data.headers || {};
  headers = cleanProtectedHeaders(headers); // ← Prevents duplicates

  return {
    folder_path,
    priority: options.priority,
    isDraft,
    to,
    cc,
    bcc,
    subject: decodeWords(data.subject || '') || '',
    html: processedHtml,
    text: data.text || '',
    attachments: Array.isArray(data.attachments) ? data.attachments : [],
    in_line_attachments: inlineAttachments,
    headers, // Cleaned – safe to send
    from_id: data.from_id || { email: '', name: '' },
    timestamp: new Date().toISOString(),
    is_draft: isDraft,
    read_receipt: options.readReceipt ?? false,
    message_id: data.messageId || generateMessageId(),
    draft_saved: false,
  };
};
