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

/** Text (font) color of the selection: the toolbar's "A" button. */

import { Editor } from '@tiptap/core';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Button } from '@radix-ui/themes';

type Props = { editor: Editor };

const TEXT_COLORS = [
  // Row 1 – neutrals
  '#000000',
  '#404040',
  '#666666',
  '#999999',
  '#B7B7B7',
  '#D9D9D9',
  '#EFEFEF',
  '#FFFFFF',
  // Row 2 – strong
  '#C00000',
  '#E53935',
  '#F57C00',
  '#F9A825',
  '#2E7D32',
  '#00838F',
  '#1565C0',
  '#6A1B9A',
  // Row 3 – dark
  '#7F0000',
  '#8B4513',
  '#BF360C',
  '#827717',
  '#1B5E20',
  '#004D40',
  '#0D47A1',
  '#4A148C',
];

/**
 * "#c00000" and "rgb(192, 0, 0)" as one form: a color read back from the
 * email's HTML comes as rgb().
 */
const normalizeColor = (color: string | null | undefined): string => {
  if (!color) return '';
  const value = color.trim().toLowerCase();
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d).join('') : hex[1];
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16));
    return `${r},${g},${b}`;
  }
  const rgb = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return rgb ? `${rgb[1]},${rgb[2]},${rgb[3]}` : value;
};

const TextColorMenu = ({ editor }: Props) => {
  const activeColor: string | null = editor.getAttributes('textStyle')?.color ?? null;
  const active = normalizeColor(activeColor);

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="soft" size="1" title="Text color" aria-label="Text color">
          <span className="flex flex-col items-center leading-none">
            <span className="text-[13px] font-bold">A</span>
            <span
              className="mt-[1px] h-[3px] w-3.5 rounded-sm border border-[var(--gray-6)]"
              style={{ backgroundColor: activeColor || 'currentColor' }}
            />
          </span>
        </Button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          sideOffset={6}
          align="start"
          className="
            z-50 rounded-lg border border-[var(--gray-5)]
            bg-[var(--gray-1)] shadow-xl shadow-black/10
            p-2 outline-none
          "
        >
          <div className="pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--gray-9)] select-none">
            Text color
          </div>
          <div className="grid grid-cols-8 gap-1">
            {TEXT_COLORS.map((color) => {
              const isActive = active === normalizeColor(color);
              return (
                <DropdownMenu.Item
                  key={color}
                  title={color}
                  aria-label={`Text color ${color}`}
                  onSelect={() => {
                    if (isActive) editor.chain().focus().unsetColor().run();
                    else editor.chain().focus().setColor(color).run();
                  }}
                  style={{ backgroundColor: color }}
                  className={`
                    w-6 h-6 rounded border cursor-pointer outline-none transition-all
                    ${
                      isActive
                        ? 'border-[var(--accent-9)] ring-2 ring-[var(--accent-7)] scale-110'
                        : 'border-[var(--gray-5)] hover:scale-110 hover:border-[var(--gray-8)] data-[highlighted]:scale-110 data-[highlighted]:border-[var(--gray-8)]'
                    }
                  `}
                />
              );
            })}
          </div>

          <DropdownMenu.Item
            onSelect={() => editor.chain().focus().unsetColor().run()}
            className="mt-2 w-full cursor-pointer rounded px-1 py-0.5 text-left text-xs text-[var(--gray-11)] outline-none hover:bg-[var(--gray-3)] data-[highlighted]:bg-[var(--gray-3)]"
          >
            Default color
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
};

export default TextColorMenu;
