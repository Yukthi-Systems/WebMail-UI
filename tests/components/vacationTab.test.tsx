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
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { VacationTab } from '../../src/components/settings/vacation';
import {
  DEFAULT_VACATION_SETTINGS,
  buildScriptWithVacation,
  parseVacationFromScript,
} from '../../src/components/settings/vacation/vacation-transform';
import { useCreateFilter, useFilters } from '../../src/hooks/useSieve';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../src/hooks/useToast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}));

const FILTER = '# rule:[Work]\nif header :contains "subject" "work" {\n    keep;\n}\n';
const NEW_FILTER = '# rule:[Added later]\nif true {\n    keep;\n}\n';
const SETTINGS = {
  ...DEFAULT_VACATION_SETTINGS,
  enabled: true,
  subject: 'Away',
  body: 'Back on Monday',
};

// The script as the mail server has it
let server: string;
let filterRequests: number;
let rawRequests: number;
let client: QueryClient;
let root: Root;
let container: HTMLDivElement;

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const FiltersTab = () => <p>{JSON.stringify(useFilters('main').data ?? null)}</p>;

const AddFilter = () => {
  const { mutate } = useCreateFilter();
  return <button onClick={() => mutate({ scriptName: 'main', filter: {} as never })}>Add</button>;
};

const open = async (tab: React.ReactNode) => {
  await act(async () =>
    root.render(<QueryClientProvider client={client}>{tab}</QueryClientProvider>)
  );
  await act(async () => new Promise((r) => setTimeout(r, 30)));
};

const toggle = () => container.querySelector('[role="switch"]') as HTMLButtonElement;
const isOn = () => toggle().getAttribute('aria-checked') === 'true';
const click = async (button: HTMLButtonElement) => {
  await act(async () => button.click());
  await act(async () => new Promise((r) => setTimeout(r, 30)));
};
const save = () =>
  click(
    [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Save Vacation'))!
  );

beforeEach(() => {
  server = buildScriptWithVacation(FILTER, SETTINGS);
  filterRequests = 0;
  rawRequests = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.includes('/sieve/filters/')) {
        server += `\n${NEW_FILTER}`;
        return reply({ message: 'ok' });
      }
      if (init?.method === 'POST') {
        server = new URL(url, 'https://example.com').searchParams.get('script_content')!;
        return reply({ message: 'ok' });
      }
      if (url.endsWith('/raw')) {
        rawRequests += 1;
        return reply({ message: 'ok', raw_data: server });
      }
      if (url.includes('/sieve/filters/')) {
        filterRequests += 1;
        return reply({ filters: [] });
      }
      return reply({ scripts: { active: 'main', scripts: [] } });
    })
  );
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('vacation tab', () => {
  it('stays off after saving, leaving the tab and coming back', async () => {
    await open(<VacationTab />);
    expect(isOn()).toBe(true);
    await click(toggle());
    await save();
    expect(parseVacationFromScript(server)?.enabled).toBe(false);

    await open(<p>Other tab</p>);
    await open(<VacationTab />);
    expect(isOn()).toBe(false);
  });

  it('asks the server for the script only once when nothing else changed it', async () => {
    for (let visit = 0; visit < 5; visit++) {
      await open(<VacationTab />);
      await click(toggle());
      await save();
      await open(<p>Other tab</p>);
    }
    expect(rawRequests).toBe(1);
  });

  it('can be turned on again with the same message', async () => {
    await open(<VacationTab />);
    await click(toggle());
    await save();
    await open(<p>Other tab</p>);
    await open(<VacationTab />);
    await click(toggle());
    await save();
    await open(<p>Other tab</p>);
    await open(<VacationTab />);
    expect(isOn()).toBe(true);
    expect(parseVacationFromScript(server)).toEqual(SETTINGS);
    expect(server).toContain('# rule:[Work]');
  });

  it('keeps filters that were added after the tab was last open', async () => {
    await open(<VacationTab />);
    await open(<AddFilter />);
    await click(container.querySelector('button')!);
    await open(<VacationTab />);
    await click(toggle());
    await save();
    expect(server).toContain('# rule:[Added later]');
    expect(server).toContain('# rule:[Work]');
  });

  it('makes the filter list load again after saving', async () => {
    await open(<FiltersTab />);
    await open(<VacationTab />);
    await click(toggle());
    await save();
    await open(<FiltersTab />);
    expect(filterRequests).toBe(2);
  });
});

describe('vacation message', () => {
  const messages = [
    'Back; on Monday',
    'Line one\nLine two',
    'Say "hi" \\ bye',
    'if false { text',
    'my vacation; "really"',
  ];

  it.each(messages)('stays the same when turned off and on: %j', (body) => {
    const settings = { ...SETTINGS, body };
    const on = buildScriptWithVacation(FILTER, settings);
    expect(parseVacationFromScript(on)).toEqual(settings);
    const off = buildScriptWithVacation(on, { ...settings, enabled: false });
    expect(parseVacationFromScript(off)).toEqual({ ...settings, enabled: false });
    expect(buildScriptWithVacation(off, parseVacationFromScript(off)!)).toBe(off);
  });
});
