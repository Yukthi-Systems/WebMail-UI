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

// src/components/email/ThreadView.tsx
import { Button } from '@radix-ui/themes';
import { FaEnvelope, FaExpand, FaTimes } from 'react-icons/fa';
import { BiRefresh } from 'react-icons/bi';
import ThreadEmailCard from './ThreadEmailCard';
import ThreadLoadingState from './ThreadLoadingState';
import { useAtomValue } from 'jotai';
import { userSettingsAtom } from '../../../../../state/settings';
import { useMemo, useRef } from 'react';
import { findOpenEmail, useScrollToOpenEmail } from '../../../../../hooks/useScrollToOpenEmail';
import { isUnreadThreadEmail, type EmailLike } from '../../../../../utils/threads';
import { useUserTimezone } from '../../../../../hooks/useTimezone';

interface ThreadViewProps {
  listofThreadEmails: EmailLike[];
  /** UID of the email that was opened (in folderPath) */
  messageId: string;
  folderPath?: string;
  /**
   * Search in conversation view: UIDs (in folderPath) of the emails that
   * matched.
   */
  matchedEmailIds?: number[];
  date: string;
  onContentLoaded?: (content: string) => void;
  splitView?: boolean;
  onBack?: () => void;
  /** Opens the email in the large view (shown next to the close button) */
  onExpand?: () => void;
  formatUserDateNice: (date: string) => string;
  onReply?: (email: EmailLike) => void;
  onForward?: (email: EmailLike) => void;
  onForwardAsAttachment?: (email: EmailLike, rawContent: string) => void;
  onEditAsNew?: (email: EmailLike) => void;
  onReplyAll?: (email: EmailLike) => void;
  handleSingleEmailDelete?: (email: EmailLike) => void;
  isLoadingInitial: boolean;
  FilteredListLength?: (email: EmailLike) => void;
  handleSingleEmailMarkAsFlagged?: (emailId: string, action: boolean) => void;
  handleSingleEmailMarkAsRead?: (emailId: string, action: boolean) => void;
  reFetchMails?: () => void;
  isRefetching?: boolean;
  onSaveAsContact?: () => void;
}

/** UIDs are per folder. */
const emailKey = (email: EmailLike) => `${email.folderPath ?? ''}:${email.id}`;
export const ThreadView = ({
  listofThreadEmails,
  messageId,
  folderPath = '',
  matchedEmailIds,
  date,
  onContentLoaded,
  splitView,
  onBack,
  onExpand,
  formatUserDateNice,
  onReply = () => {},
  onForward = () => {},
  onForwardAsAttachment,
  onReplyAll = () => {},
  onEditAsNew = () => {},
  handleSingleEmailDelete = () => {},
  FilteredListLength = () => {},
  isLoadingInitial,
  handleSingleEmailMarkAsFlagged = () => {},
  handleSingleEmailMarkAsRead = () => {},
  reFetchMails = () => {},
  isRefetching = false,
  onSaveAsContact,
}: ThreadViewProps) => {
  const userSettings = useAtomValue(userSettingsAtom);
  const { formatEmailDate } = useUserTimezone();
  const sortOrder = userSettings?.email?.thread_sort_order || 'desc';

  // Must run unconditionally (rules-of-hooks) — moved above the isLoadingInitial
  // early return below, which previously made this hook call conditional.
  const sortedEmails = useMemo(() => {
    return [...listofThreadEmails].sort((a, b) => {
      const timeA = new Date(a.Date as string).getTime() || 0;
      const timeB = new Date(b.Date as string).getTime() || 0;

      if (sortOrder === 'desc') {
        return timeB - timeA;
      } else {
        return timeA - timeB;
      }
    });
  }, [listofThreadEmails, sortOrder]);

  // Open at the email that was clicked, wherever the sort order puts it
  const openEmail = findOpenEmail(sortedEmails, messageId, folderPath, matchedEmailIds);
  const openEmailRef = useRef<HTMLDivElement>(null);
  useScrollToOpenEmail(
    openEmailRef,
    `${folderPath}:${messageId}`,
    !isLoadingInitial && !!openEmail
  );

  // Unread when the conversation was opened: opening marks them read, but they
  // stay marked as new while it is open, so it's clear which ones weren't read yet
  const openKey = `${folderPath}:${messageId}`;
  const newAtOpen = useRef({ openKey: '', keys: new Set<string>() });
  if (!isLoadingInitial && listofThreadEmails.length > 0 && newAtOpen.current.openKey !== openKey) {
    newAtOpen.current = {
      openKey,
      keys: new Set(listofThreadEmails.filter(isUnreadThreadEmail).map(emailKey)),
    };
  }
  const isNew = (email: EmailLike) =>
    isUnreadThreadEmail(email) || newAtOpen.current.keys.has(emailKey(email));

  const listRef = useRef<HTMLDivElement>(null);
  const unreadCount = listofThreadEmails.filter(isNew).length;
  const showFirstUnread = () =>
    listRef.current
      ?.querySelector('[data-unread]')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  if (isLoadingInitial) {
    return (
      <div className="h-full flex flex-col">
        <ThreadHeader
          listofThreadEmails={listofThreadEmails}
          date={date}
          formatUserDateNice={formatUserDateNice}
          formatDateShort={formatEmailDate}
          splitView={splitView}
          onBack={onBack}
          onExpand={onExpand}
          showCount={false}
          isRefetching={false}
          onRefresh={reFetchMails}
        />
        <ThreadLoadingState />
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <ThreadHeader
        listofThreadEmails={listofThreadEmails}
        date={date}
        formatUserDateNice={formatUserDateNice}
        formatDateShort={formatEmailDate}
        splitView={splitView}
        onBack={onBack}
        onExpand={onExpand}
        showCount={true}
        unreadCount={unreadCount}
        onShowUnread={showFirstUnread}
        isRefetching={isRefetching}
        onRefresh={reFetchMails}
      />
      {/* Mobile: remove side padding, Desktop: keep padding */}
      <div ref={listRef} className="flex-1 overflow-y-auto px-0 md:px-4 py-2 md:py-3">
        {listofThreadEmails.length === 0 ? (
          <NoMessagesFound />
        ) : (
          <div className="w-full mx-auto">
            {sortedEmails.map((threadEmail, index: number) => (
              <div
                key={`${threadEmail.id}-${threadEmail.folderPath}`}
                ref={threadEmail === openEmail ? openEmailRef : undefined}
                data-unread={isNew(threadEmail) || undefined}
              >
                <ThreadEmailCard
                  threadEmail={threadEmail}
                  folderPath={threadEmail.folderPath || folderPath || ''}
                  // UIDs are per folder: the same number in Sent is another email
                  isNew={isNew(threadEmail)}
                  isCurrentEmail={
                    threadEmail.folderPath === folderPath &&
                    (String(threadEmail.id) === messageId ||
                      !!matchedEmailIds?.includes(Number(threadEmail.id)))
                  }
                  onContentLoaded={onContentLoaded}
                  foundedIn={
                    threadEmail.folderPath !== folderPath ? threadEmail.folderPath || '' : ''
                  }
                  onReply={onReply}
                  onForward={onForward}
                  onForwardAsAttachment={onForwardAsAttachment}
                  onEditAsNew={onEditAsNew}
                  onReplyAll={onReplyAll}
                  handleSingleEmailDelete={handleSingleEmailDelete}
                  onBack={onBack}
                  FilteredListLength={FilteredListLength}
                  handleSingleEmailMarkAsFlagged={handleSingleEmailMarkAsFlagged}
                  handleSingleEmailMarkAsRead={handleSingleEmailMarkAsRead}
                  reFetchMails={reFetchMails}
                  onSaveAsContact={onSaveAsContact}
                />
                {/* Divider between emails - not after last one */}
                {index < listofThreadEmails.length - 1 && (
                  <div className="my-2 md:my-3 border-t-2 md:border-t-0 border-dashed border-[var(--gray-6)] mx-4 md:mx-0" />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const ThreadHeader = ({
  listofThreadEmails,
  date,
  formatUserDateNice,
  formatDateShort,
  splitView,
  onBack,
  onExpand,
  showCount,
  unreadCount = 0,
  onShowUnread,
  isRefetching,
  onRefresh,
}: {
  listofThreadEmails: EmailLike[];
  date: string;
  formatUserDateNice: (date: string) => string;
  /** Compact date like the list's; the full one is shown on hover. */
  formatDateShort: (date: string) => string;
  splitView?: boolean;
  onBack?: () => void;
  /** Opens the email in the large view (shown next to the close button) */
  onExpand?: () => void;
  showCount: boolean;
  /** Emails not read yet; opening a card reads it. */
  unreadCount?: number;
  onShowUnread?: () => void;
  isRefetching: boolean;
  onRefresh: () => void;
}) => (
  <div className="px-2 md:px-6 py-2 md:py-1.5 border-b border-[var(--gray-6)] bg-[var(--gray-2)]">
    {/* Mobile: Stack vertically, Desktop: Horizontal */}
    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-1.5 md:gap-0">
      {/* Title Row */}
      <div className="flex items-center justify-between md:justify-start gap-1.5 md:gap-2">
        <h2 className="text-base md:text-lg font-semibold text-[var(--gray-12)] flex-1 md:flex-none">
          <span className="hidden md:inline">Conversation Thread</span>
          <span className="md:hidden">Thread</span>
          {showCount && (
            <span className="ml-1 md:ml-2 text-sm md:text-base">({listofThreadEmails.length})</span>
          )}
        </h2>

        {showCount && unreadCount > 0 && (
          <button
            type="button"
            onClick={onShowUnread}
            title="New in this conversation since you last read it. Click to go to the first one."
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--blue-6)] bg-[var(--blue-3)] hover:bg-[var(--blue-4)] px-2.5 py-0.5 text-xs font-medium text-[var(--blue-11)] transition-colors flex-shrink-0"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--blue-9)]" />
            {unreadCount} new
          </button>
        )}

        {/* Refresh indicator - mobile inline with title */}
        {isRefetching && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--gray-11)]">
            <BiRefresh className="w-3 h-3 animate-spin" />
            <span className="hidden sm:inline">Refreshing...</span>
          </div>
        )}
      </div>

      {/* Actions Row - Mobile: Full width below, Desktop: Right side */}
      <div className="flex items-center justify-between md:justify-end gap-1.5 md:gap-3">
        <div
          className="text-xs md:text-sm text-[var(--gray-11)] flex items-center gap-1 whitespace-nowrap"
          title={`Latest: ${formatUserDateNice(date)}`}
        >
          <span className="hidden sm:inline">Latest:</span>
          <span>{formatDateShort(date)}</span>
        </div>

        <div className="flex items-center gap-2">
          {/* Manual refresh button */}
          <Button
            variant="ghost"
            size="1"
            onClick={onRefresh}
            disabled={isRefetching}
            title="Refresh thread"
            className="transition-opacity hover:opacity-80"
          >
            <BiRefresh className={`w-4 h-4 ${isRefetching ? 'animate-spin' : ''}`} />
          </Button>

          {splitView && onExpand && (
            <Button
              title="Open in large view (or double-click the email)"
              aria-label="Open in large view"
              variant="outline"
              size="1"
              onClick={onExpand}
            >
              <FaExpand className="w-3.5 h-3.5 text-[var(--accent-11)]" />
            </Button>
          )}
          {splitView && <CloseButton onClick={onBack} />}
        </div>
      </div>
    </div>
  </div>
);

const CloseButton = ({ onClick }: { onClick?: () => void }) => (
  <Button
    title="Close email"
    aria-label="Close email"
    variant="outline"
    size="1"
    onClick={onClick}
    className="gap-1.5"
  >
    <FaTimes className="w-3.5 h-3.5 md:w-4 md:h-4 text-[var(--accent-11)] group-hover:text-[var(--accent-12)]" />
  </Button>
);

const NoMessagesFound = () => (
  <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
    <FaEnvelope className="w-10 h-10 md:w-12 md:h-12 text-[var(--gray-9)] mb-3" />
    <h3 className="text-base md:text-lg font-semibold text-[var(--gray-12)] mb-1.5">
      No messages found
    </h3>
    <p className="text-sm text-[var(--gray-11)] max-w-md">
      Could not find any messages in this conversation thread.
    </p>
  </div>
);
