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
import { describe, expect, it } from 'vitest';
import {
  transformFromApiFormat,
  transformToApiFormat,
  type UIAction,
  type UIFilter,
  type UIRule,
} from '../../src/components/settings/filters/filterTransform';
import { ACTIONS } from '../../src/components/settings/filters/actionsConfig';
import { RULE_FIELDS, type DynamicField } from '../../src/components/settings/filters/rulesConfig';
import { validateFilter } from '../../src/components/settings/filters/validation';

type Values = Record<string, string>;

// Every combination the form offers, with a value in each text box
const allValues = (fields: DynamicField[], prefix = 'field'): Values[] =>
  fields.reduce<Values[]>(
    (combinations, field, index) => {
      const path = `${prefix}${index}`;
      const options: Values[] =
        field.type === 'select'
          ? (field.options ?? []).flatMap(({ value }) =>
              allValues(field.dependentFields?.[value] ?? [], `${path}.`).map((nested) => ({
                [path]: value,
                ...nested,
              }))
            )
          : [{ [path]: field.type === 'number' ? '25' : 'X-Test' }];

      return combinations.flatMap((values) => options.map((option) => ({ ...values, ...option })));
    },
    [{}]
  );

const allRules = RULE_FIELDS.flatMap(({ value: field, operators }) =>
  allValues(operators[0].fields ?? []).map((values) => ({ field, values }))
);

const filterWith = (
  rule: Omit<UIRule, 'id'>,
  action: Omit<UIAction, 'id'> = { type: 'keep_in_inbox', values: {} }
): UIFilter => ({
  name: 'Test',
  enabled: true,
  scope: 'all',
  rules: [{ id: 'rule-0', ...rule }],
  actions: [{ id: 'action-0', ...action }],
});

// Save, then open again. The API gives the flags back one by one, not as a list
const reopen = (filter: UIFilter) => {
  const saved = transformToApiFormat(filter);
  return transformFromApiFormat({
    ...saved,
    actions: saved.actions.map((action) => action.flat()),
  });
};

const readRule = (condition: string[]) =>
  transformFromApiFormat({ name: 'Test', conditions: [condition], match_type: 'allof' }).rules[0];

describe('Filter rules', () => {
  it.each(allRules.map((rule) => [`${rule.field}: ${Object.values(rule.values).join(' ')}`, rule]))(
    '%s stays the same after saving',
    (_, rule) => {
      const filter = filterWith(rule as Omit<UIRule, 'id'>);
      const reopened = reopen(filter);

      expect(validateFilter(filter)).toEqual({});
      expect(reopened.rules[0]).toMatchObject(filter.rules[0]);
      expect(transformToApiFormat(reopened)).toEqual(transformToApiFormat(filter));
    }
  );

  it.each([
    ['is_duplicate', ':is'],
    ['is_not_duplicate', ':notis'],
  ])('message %s is saved as the duplicate test', (field0, operator) => {
    const { conditions } = transformToApiFormat(
      filterWith({ field: 'message', values: { field0 } })
    );
    expect(conditions).toEqual([['message', operator, 'duplicate']]);
  });

  it('writes a one digit month with two digits', () => {
    const values = { field0: 'month', 'field0.0': 'is_equal', 'field0.0.0': '1' };
    const { conditions } = transformToApiFormat(filterWith({ field: 'date', values }));
    expect(conditions[0][5]).toBe('01');
  });

  it('opens the rules saved before', () => {
    expect(readRule(['message', ':contains', '']).values.field0).toBe('is_not_duplicate');
    expect(readRule(['date', ':contains', 'year 2026'])).toMatchObject({
      field: 'date',
      values: { field0: 'year', 'field0.0': 'contains', 'field0.0.0': '2026' },
    });
    expect(readRule(['body', ':raw', ':contains', 'a'])).toMatchObject({
      field: 'body',
      values: { field0: 'contains', 'field0.0': 'a' },
    });
  });

  it.each(['all', 'any', 'all_messages'] as const)('keeps the scope: %s', (scope) => {
    const filter = {
      ...filterWith({ field: 'message', values: { field0: 'is_duplicate' } }),
      scope,
    };
    const saved = transformToApiFormat(filter);
    // The API reads `true` back as no conditions
    const conditions = scope === 'all_messages' ? [] : saved.conditions;
    expect(transformFromApiFormat({ ...saved, conditions }).scope).toBe(scope);
  });
});

describe('Filter actions', () => {
  const rule = { field: 'subject', values: { field0: 'contains', 'field0.0': 'a' } };
  const flags = { read: true, answered: true, flagged: true, deleted: true, draft: true };

  it.each(ACTIONS.map(({ value }) => value))('%s stays the same after saving', (type) => {
    const values: Record<string, unknown> = type.endsWith('_flags')
      ? { ...flags, custom_flag: 'Work' }
      : Object.fromEntries(
          ACTIONS.find(({ value }) => value === type)!.fields.map(({ name }) => [
            name,
            'a@example.com',
          ])
        );
    const filter = filterWith(rule, { type, values });

    expect(validateFilter(filter)).toEqual({});
    expect(reopen(filter).actions[0]).toEqual({ id: 'action-0', type, values });
  });

  it('needs at least one flag, not all of them', () => {
    const withFlags = (values: Record<string, unknown>) =>
      validateFilter(filterWith(rule, { type: 'add_flags', values }));

    expect(withFlags({ read: true })).toEqual({});
    expect(withFlags({ read: false })).not.toEqual({});
  });

  it('opens the flags saved before, with extra backslashes', () => {
    const { actions } = transformFromApiFormat({
      name: 'Test',
      actions: [['addflag', '\\\\Seen']],
    });
    expect(actions[0].values).toEqual({ read: true });
  });
});
