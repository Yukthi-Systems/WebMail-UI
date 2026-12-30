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
import { FiltersList } from '../../src/components/settings/filters/FiltersList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vacation = (enabled: boolean) => ({ name: '[vacation] vacation-reply', enabled });
const onOpenVacation = vi.fn();
let root: Root;
let container: HTMLDivElement;

const render = (filters: { name: string; enabled: boolean }[], isActiveSet = true) =>
  act(async () =>
    root.render(
      <FiltersList
        filters={filters}
        isActiveSet={isActiveSet}
        onOpenVacation={onOpenVacation}
        onCreateFilter={vi.fn()}
        onEditFilter={vi.fn()}
        onDeleteFilter={vi.fn()}
        onToggleFilter={vi.fn()}
        onDisableAll={vi.fn()}
      />
    )
  );
const row = () =>
  [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Vacation Auto-Reply')
  );

beforeEach(() => {
  onOpenVacation.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('vacation in the filter list', () => {
  it.each([
    [true, 'On'],
    [false, 'Off'],
  ])('is shown with its state and opens the Vacation tab (enabled: %s)', async (enabled, label) => {
    await render([vacation(enabled)]);
    expect(row()?.querySelector('.rounded')?.textContent).toBe(label);
    expect(container.textContent).toContain('No other filters in this set');
    expect(container.textContent).not.toContain('Disable All');
    await act(async () => row()!.click());
    expect(onOpenVacation).toHaveBeenCalledOnce();
  });

  it('does not open the tab from an inactive set, which the tab cannot edit', async () => {
    await render([vacation(true)], false);
    expect(row()?.textContent).toContain('Activate this set');
    await act(async () => row()!.click());
    expect(onOpenVacation).not.toHaveBeenCalled();
  });

  it('is shown above the other filters', async () => {
    await render([{ name: 'Work', enabled: true }, vacation(true)]);
    expect(row()).toBeDefined();
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(1);
    expect(container.textContent).not.toContain('No other filters');
  });

  it('is not shown when the set has none', async () => {
    await render([]);
    expect(row()).toBeUndefined();
    expect(container.textContent).toContain('No filters found');
  });
});
