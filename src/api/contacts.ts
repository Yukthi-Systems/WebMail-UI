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

import { authHeaders } from './session';
import type { CreateContactData } from '../utils/contact';
import { API_URL } from './config';
import { fetchWithAuth } from './fetchWrapper';
import { loginMethodAtom } from '../state/auth';
import { webmailStore } from '../store';

interface Contact {
  contact_id: number | string;
  name: string;
  email: string;
  phone: string | null;
  notes: string | null;
  created_at: string | null;
  modified_at: string | null;
}

interface ContactResponse {
  data: Contact[];
  total_count: number;
  total_pages: number;
  current_page: number;
  page_size: number;
  has_next: boolean | null;
  has_previous: boolean | null;
  next_page: number | null;
  previous_page: number | null;
  first_page: number | null;
  last_page: number | null;
  page_number: number | null;
}

export const getContacts = async (
  page: number = 1,
  perPage: number = 15
): Promise<ContactResponse> => {
  const res = await fetchWithAuth(`${API_URL}/contacts/list?page=${page}&page_size=${perPage}`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
    },
  });
  if (!res.ok) {
    const error = await res.json();
    throw new Error(error.message || 'Unable to list contacts');
  }
  return await res.json();
};

export const createContact = async (contactData: CreateContactData) => {
  const res = await fetchWithAuth(`${API_URL}/contacts/create`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
    },
    body: JSON.stringify(contactData),
  });
  if (res.status !== 201) {
    const error = await res.json();
    throw new Error(error.message || 'Unable to create contact');
  }
  return await res.json();
};

export const editContact = async (contactData: CreateContactData, contact_id: string | number) => {
  const res = await fetchWithAuth(`${API_URL}/contacts/item/${contact_id}`, {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
    },
    body: JSON.stringify(contactData),
  });
  if (res.status !== 200) {
    const error = await res.json();
    throw new Error(error.message || 'Unable to create contact');
  }
  return await res.json();
};

export const deleteContact = async (contact_id: string | number) => {
  const res = await fetchWithAuth(`${API_URL}/contacts/item/${contact_id}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
    },
  });
  if (res.status !== 200) {
    const error = await res.json();
    throw new Error(error.message || 'Unable to delete contact');
  }
  return await res.json();
};

export class BulkContactError extends Error {
  status?: number;
  data?: unknown;
  details?: unknown;
}

export const createBulkContact = async (contactData: CreateContactData[]) => {
  try {
    const res = await fetchWithAuth(`${API_URL}/contacts/bulk`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: JSON.stringify(contactData),
    });

    const data = await res.json();
    if (!res.ok) {
      // Changed from res.status !== 201
      const errorMessage = data.message || data.error || 'Unable to create contacts';
      const error = new BulkContactError(errorMessage);
      error.status = res.status;
      error.data = data;
      error.details = data.details;

      console.error('Throwing error:', error);
      throw error;
    }

    return data;
  } catch (error) {
    console.error('Caught error in createBulkContact:', error);
    throw error; // Re-throw to ensure React Query catches it
  }
};

export interface OrganizationContactsResponse {
  contacts: { name: string; email: string }[];
  page: number;
  has_next: boolean;
}

/** People of the user's organization, by name or email (empty query: everyone). */
export const getOrganizationContacts = async (
  query: string,
  page: number = 1,
  perPage: number = 25
): Promise<OrganizationContactsResponse> => {
  const params = new URLSearchParams({ query, page: String(page), page_size: String(perPage) });
  const res = await fetchWithAuth(`${API_URL}/contacts/organization?${params}`, {
    headers: authHeaders(),
  });
  return await res.json();
};

const MIN_ORGANIZATION_CHARS = 2;


export const getOrganizationSuggestions = async (term: string) => {
  if (webmailStore.get(loginMethodAtom) !== 'sso' || term.length < MIN_ORGANIZATION_CHARS) {
    return [];
  }
  try {
    const { contacts } = await getOrganizationContacts(term);
    return contacts.map((c) => ({ ...c, contact_id: `org-${c.email}`, isOrganization: true }));
  } catch (error) {
    console.error('Failed to fetch organization contacts:', error);
    return [];
  }
};

export { type Contact };
