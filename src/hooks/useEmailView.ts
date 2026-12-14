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

// src/hooks/useEmailView.ts
import { QUERY_RETRY, retryDelay, shouldRetry } from '../api/retryPolicy';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import {
  emailAttachment,
  emailView,
  type EmailViewAttachment,
  type EmailViewResponse,
} from '../api/mailbox';
import { HttpError } from '../api/fetchWrapper';
import { emailAttachmentCacheKey, emailViewCacheKey } from '../utils/emailCache';
import { isTnefAttachment, unpackTnefBase64 } from '../utils/tnef';
import { normalizeMimeType } from '../components/common/attachmentPreview/previewUtils';

export { emailAttachmentCacheKey, emailViewCacheKey };

/**
 * Attachment as consumed by the viewer components (EmailTabs, EmailHtmlContent,
 * EmailAttachments, printing). `content` (base64) is only present once the part
 * has been downloaded — use `loadContent()` to fetch it on demand.
 */
export interface ViewAttachment {
  partId: string;
  filename: string;
  mimeType: string;
  size: number;
  contentId?: string;
  isInline: boolean;
  content?: string;
  loadContent: () => Promise<string>;
}

export interface ParsedEmailView {
  html?: string;
  text?: string;
  attachments: ViewAttachment[];
  headers: Record<string, string>;
  flags: string[];
}

// Keyed by folder + UID, which never points to another email (the folder's
// cache is dropped if its UIDVALIDITY changes), so it is always safe to cache
const CACHE_TIMES = {
  staleTime: 10 * 60 * 1000,
  gcTime: 30 * 60 * 1000,
};

export const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      resolve(dataUrl.slice(dataUrl.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export const isEmailGoneError = (error: unknown) =>
  error instanceof HttpError && error.status === 404;

export const attachmentErrorMessage = (error: unknown): string => {
  if (error instanceof HttpError) {
    if (error.status === 404) {
      return 'This attachment is no longer available. The email may have been moved or deleted.';
    }
    if (error.status === 424) {
      return 'The mail server could not provide this attachment. Please try again.';
    }
  }
  return 'Failed to download attachment. Please try again.';
};

export const emailViewErrorMessage = (error: unknown): string => {
  if (isEmailGoneError(error)) {
    return 'This email no longer exists. It may have been moved or deleted in another client.';
  }
  if (error instanceof HttpError && error.status === 424) {
    return 'The mail server could not load this email. Please try again.';
  }
  return error instanceof Error ? error.message : 'Failed to load email.';
};

/**
 * Opens an email (UID of folderPath): body + attachment list only, marks it as
 * read.
 */
export function useEmailView(uid: string, folderPath: string, enabled = true, markAsRead = true) {
  return useQuery({
    queryKey: emailViewCacheKey(folderPath, uid),
    queryFn: () => emailView(uid, folderPath, markAsRead),
    enabled: enabled && /^\d+$/.test(uid) && !!folderPath,
    ...QUERY_RETRY,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    ...CACHE_TIMES,
  });
}

/** Warms the view cache on hover without marking the email as read. */
export const useEmailViewPrefetch = () => {
  const queryClient = useQueryClient();

  const prefetchEmailView = useCallback(
    (uid: string, folderPath: string) => {
      if (!/^\d+$/.test(uid) || !folderPath) return;

      const queryKey = emailViewCacheKey(folderPath, uid);
      if (queryClient.getQueryData(queryKey)) return;

      // Delay so priority requests (the email being opened) finish first
      setTimeout(() => {
        const isAnythingFetching = queryClient.isFetching({ queryKey: ['email', 'view'] }) > 0;
        if (!isAnythingFetching) {
          queryClient.prefetchQuery({
            queryKey,
            queryFn: () => emailView(uid, folderPath, false),
            ...CACHE_TIMES,
          });
        }
      }, 600);
    },
    [queryClient]
  );

  return { prefetchEmailView };
};

const cidOf = (attachment: EmailViewAttachment) =>
  attachment.content_id ? attachment.content_id.replace(/^<|>$/g, '') : '';

// Parts downloaded right away: images embedded in the HTML body (cid:) and
// calendar invites (the ICS viewer renders above the body). Everything else
// is downloaded only when the user clicks it.
const MAX_EAGER_CALENDAR_BYTES = 1024 * 1024;
// winmail.dat is opened right away to list the files inside it (see utils/tnef)
const MAX_EAGER_TNEF_BYTES = 25 * 1024 * 1024;
const isTnefPart = (attachment: EmailViewAttachment) =>
  isTnefAttachment(attachment.filename || '', attachment.content_type || '');
const isEagerPart = (attachment: EmailViewAttachment, html: string) => {
  const cid = cidOf(attachment);
  if (cid && (attachment.is_inline || html.includes(`cid:${cid}`))) return true;
  if (isTnefPart(attachment)) return attachment.size <= MAX_EAGER_TNEF_BYTES;
  return attachment.content_type === 'text/calendar' && attachment.size <= MAX_EAGER_CALENDAR_BYTES;
};

// Module-level so useQueries can memoize the combined result
const combineData = (results: { data?: string }[]) => results.map((result) => result.data);

/**
 * Adapts a /email/view response to the shape the viewer components expect,
 * downloading inline images in the background (the body renders immediately; a
 * failed image just stays broken).
 */
export function useParsedEmailView(
  view: EmailViewResponse | undefined,
  uid: string,
  folderPath: string
): ParsedEmailView | null {
  const queryClient = useQueryClient();

  const fetchPart = useCallback(
    async (partId: string, inline: boolean) =>
      blobToBase64(await emailAttachment(uid, partId, folderPath, inline)),
    [uid, folderPath]
  );

  const loadAttachment = useCallback(
    (partId: string) =>
      queryClient.fetchQuery({
        queryKey: emailAttachmentCacheKey(folderPath, uid, partId),
        queryFn: () => fetchPart(partId, false),
        ...CACHE_TIMES,
      }),
    [queryClient, uid, folderPath, fetchPart]
  );

  const eagerParts = useMemo(
    () => view?.attachments?.filter((a) => isEagerPart(a, view.body?.html || '')) ?? [],
    [view]
  );

  const eagerContent = useQueries({
    queries: eagerParts.map((attachment) => ({
      queryKey: emailAttachmentCacheKey(folderPath, uid, attachment.part_id),
      queryFn: () => fetchPart(attachment.part_id, true),
      retry: shouldRetry(1),
      retryDelay,
      refetchOnWindowFocus: false,
      ...CACHE_TIMES,
    })),
    combine: combineData,
  });

  return useMemo(() => {
    if (!view) return null;

    const contentByPart = new Map(
      eagerParts.map((attachment, index) => [attachment.part_id, eagerContent[index]])
    );

    return {
      html: view.body?.html ?? undefined,
      text: view.body?.text ?? undefined,
      headers: view.headers ?? {},
      flags: view.flags ?? [],
      attachments: (view.attachments ?? []).flatMap((attachment): ViewAttachment[] => {
        const content = contentByPart.get(attachment.part_id);
        // Outlook's winmail.dat: show the files inside it instead, once downloaded
        const inner = content && isTnefPart(attachment) ? unpackTnefBase64(content) : null;
        if (inner) {
          return inner.map((file, index) => ({
            partId: `${attachment.part_id}/tnef-${index}`,
            filename: file.filename,
            mimeType: normalizeMimeType(file.mimeType || '', file.filename),
            size: file.size,
            isInline: false,
            content: file.content,
            loadContent: () => Promise.resolve(file.content),
          }));
        }
        return [
          {
            partId: attachment.part_id,
            filename: attachment.filename,
            mimeType: attachment.content_type || 'application/octet-stream',
            size: attachment.size,
            contentId: cidOf(attachment) || undefined,
            isInline: attachment.is_inline,
            content,
            loadContent: () => loadAttachment(attachment.part_id),
          },
        ];
      }),
    };
  }, [view, eagerParts, eagerContent, loadAttachment]);
}
