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

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Theme } from '@radix-ui/themes';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RecipientField from '../../src/components/composer/RecipientField';
import { OrganizationContacts } from '../../src/components/contacts/OrganizationContacts';
import { loginMethodAtom } from '../../src/state/auth';
import type { EmailAddress } from '../../src/state/composer';
import { webmailStore } from '../../src/store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saved = [{ contact_id: 1, name: 'Saved Name', email: 'both@example.com' }];
const people = [
  { name: 'Org Name', email: 'Both@example.com' },
  { name: 'Test Person', email: 'person@example.com' },
];
let organizationOk = true;
let organizationUrls: string[] = [];
let root: Root;
let container: HTMLDivElement;

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const Field = () => {
  const [value, setValue] = useState<EmailAddress[]>([]);
  return <RecipientField label="To" placeholder="To" value={value} onChange={setValue} />;
};

const render = (ui: React.ReactNode) =>
  act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <Theme>{ui}</Theme>
      </QueryClientProvider>
    )
  );

const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));

const type = async (text: string) => {
  const input = container.querySelector('input') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await wait(400);
};

const rows = () =>
  [...container.querySelectorAll('[data-suggestion-item]')].map((row) => row.textContent);

const clickButton = (name: string) =>
  act(async () => {
    [...container.querySelectorAll('button')].find((b) => b.textContent === name)!.click();
  });

beforeEach(() => {
  organizationOk = true;
  organizationUrls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/contacts/search')) return reply({ contacts: saved });
      if (!url.includes('/contacts/organization')) return reply({});
      organizationUrls.push(url);
      if (!organizationOk) return reply({ message: 'Not Found' }, 404);
      return reply({ contacts: people, page: 1, has_next: url.includes('page=1&') });
    })
  );
  webmailStore.set(loginMethodAtom, 'sso');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  webmailStore.set(loginMethodAtom, null);
  vi.unstubAllGlobals();
});

describe('organization people in the recipient suggestions', () => {
  it('lists them after the saved contacts, each address once', async () => {
    await render(<Field />);
    await type('te');
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain('Saved Name');
    expect(rows()[1]).toContain('person@example.com');
    expect(rows()[1]).toContain('Organization');
  });

  it('are not requested for one letter or for password users', async () => {
    await render(<Field />);
    await type('t');
    webmailStore.set(loginMethodAtom, 'password');
    await type('te');
    expect(organizationUrls).toEqual([]);
    expect(rows()).toHaveLength(1);
  });

  it('keep the saved contacts when the organization request fails', async () => {
    organizationOk = false;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await render(<Field />);
    await type('te');
    expect(rows()).toHaveLength(1);
  });
});

describe('organization tab', () => {
  it('lists people, pages, and goes back to page 1 on a new search', async () => {
    await render(<OrganizationContacts />);
    await wait(20);
    expect(container.textContent).toContain('Test Person');

    await clickButton('Next');
    await wait(20);
    expect(organizationUrls[organizationUrls.length - 1]).toContain('page=2&');
    expect(container.textContent).toContain('Page 2');

    await type('a&b');
    expect(organizationUrls[organizationUrls.length - 1]).toContain('query=a%26b&page=1&');
  });
});
