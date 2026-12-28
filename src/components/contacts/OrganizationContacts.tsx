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

import { useState } from 'react';
import { Button, Flex, Text, TextField } from '@radix-ui/themes';
import { FaMagnifyingGlass } from 'react-icons/fa6';
import { useDebounce } from 'use-debounce';
import { useOrganizationContacts } from '../../hooks/useContacts';

/** View-only list of the people in the user's organization, with search. */
export const OrganizationContacts = () => {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [query] = useDebounce(search.trim(), 300);
  const { data, isPending, isError, refetch } = useOrganizationContacts(query, page);
  const contacts = data?.contacts ?? [];

  return (
    <Flex direction="column" gap="3" className="px-4 md:px-0">
      <TextField.Root
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
        placeholder="Search by name or email"
        aria-label="Search organization"
        className="w-full max-w-md"
      >
        <TextField.Slot>
          <FaMagnifyingGlass size={12} />
        </TextField.Slot>
      </TextField.Root>

      {isPending ? (
        <Text size="2" color="gray">
          Loading...
        </Text>
      ) : isError ? (
        <Flex align="center" gap="3">
          <Text size="2" color="red">
            Failed to load your organization
          </Text>
          <Button size="1" variant="soft" onClick={() => refetch()}>
            Retry
          </Button>
        </Flex>
      ) : contacts.length === 0 ? (
        <Text size="2" color="gray">
          No people found
        </Text>
      ) : (
        <div className="divide-y divide-[var(--gray-4)] border border-[var(--gray-5)] rounded-lg">
          {contacts.map((contact) => (
            <div key={contact.email} className="px-4 py-2 min-w-0">
              <Text as="div" size="2" weight="medium" truncate>
                {contact.name}
              </Text>
              <Text as="div" size="2" color="gray" truncate>
                {contact.email}
              </Text>
            </div>
          ))}
        </div>
      )}

      {(page > 1 || data?.has_next) && (
        <Flex justify="end" align="center" gap="3">
          <Button size="1" variant="soft" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Text size="1">Page {page}</Text>
          <Button
            size="1"
            variant="soft"
            disabled={!data?.has_next}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </Flex>
      )}
    </Flex>
  );
};
