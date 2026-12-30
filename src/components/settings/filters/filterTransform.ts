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

import type { SieveFilters, SieveFilterCondition, SieveFilterAction } from '../../../api/sieve';

// UI Format
// Values shape varies per rule `field`/action `type` discriminator with no
// fixed schema (field0, field0.0, size, comparison, etc. depending on which
// rule/action kind it is) — kept as a free-form string bag rather than a
// discriminated union.
export interface UIRule {
  id: string;
  field: string;
  values: { [key: string]: string | undefined };
}

export interface UIAction {
  id: string;
  type: string;
  values: { [key: string]: unknown };
}

// The real API filter payload uses `disabled`, not `SieveFilter.enabled` —
// see the finding in CLAUDE.md. Local shape reflecting what's actually read
// here rather than the (not-quite-matching) shared `SieveFilter` type.
interface ApiFilterInput {
  name: string;
  content?: string;
  conditions?: unknown[][];
  actions?: unknown[][];
  match_type?: 'allof' | 'anyof' | '';
  disabled?: boolean;
}

export interface UIFilter {
  name: string;
  enabled: boolean;
  scope: 'all' | 'any' | 'all_messages';
  rules: UIRule[];
  actions: UIAction[];
}

// The operators of the form and their Sieve names (":not…" is a negated test)
const SIEVE_OPERATORS: Record<string, string> = {
  contains: ':contains',
  not_contains: ':notcontains',
  is_equal: ':is',
  not_equal: ':notis',
  matches_expression: ':matches',
  not_matches_expression: ':notmatches',
  matches_regex: ':regex',
  not_matches_regex: ':notregex',
};

// The date parts of the form and their Sieve names (the others are the same in both)
const SIEVE_DATE_PARTS: Record<string, string> = {
  date_yyyy_mm_dd: 'date',
  date_iso8601: 'iso8601',
  date_rfc2822: 'std11',
  date_julian: 'julian',
  time_hh_mm_ss: 'time',
  timezone: 'zone',
};

const findKey = (map: Record<string, string>, value: string) =>
  Object.keys(map).find((key) => map[key] === value);

const toUiOperator = (sieveOperator: string) =>
  findKey(SIEVE_OPERATORS, sieveOperator) ?? sieveOperator.replace(':', '');

const STANDARD_HEADERS = ['subject', 'from', 'to', 'cc', 'bcc'];

// A header check: one of the standard fields, or "..." with the header name
const toHeaderRule = (id: string, header: string, operator: string, value?: string): UIRule =>
  STANDARD_HEADERS.includes(header.toLowerCase())
    ? { id, field: header.toLowerCase(), values: { field0: operator, 'field0.0': value } }
    : { id, field: '.', values: { field0: header, field1: operator, 'field1.0': value } };

// The user's own time zone, e.g. "+0530"
const getTimeZone = () => {
  const offset = -new Date().getTimezoneOffset();
  const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return `${offset < 0 ? '-' : '+'}${pad(Math.abs(offset) / 60)}${pad(Math.abs(offset) % 60)}`;
};

const toDateCondition = (rule: UIRule): string[] => {
  const {
    field0: part = '',
    'field0.0': operator = 'contains',
    'field0.0.0': value = '',
  } = rule.values;
  // Sieve has two digits here: month "1" would never be equal to "01"
  const needsTwoDigits =
    ['month', 'day', 'hour', 'minute'].includes(part) &&
    ['is_equal', 'not_equal'].includes(operator);
  // The time zone of the message itself, everything else is in the user's
  const zone =
    rule.field === 'date' && part === 'timezone' ? [':originalzone', ''] : [':zone', getTimeZone()];

  return [
    rule.field === 'date' ? 'date' : 'currentdate',
    ...zone,
    SIEVE_OPERATORS[operator] || ':contains',
    SIEVE_DATE_PARTS[part] ?? part,
    needsTwoDigits ? value.padStart(2, '0') : value,
  ];
};

export const transformToApiFormat = (uiFilter: UIFilter): SieveFilters => {
  const conditions: SieveFilterCondition[] = uiFilter.rules
    .filter((rule) => rule.field && Object.keys(rule.values).length > 0)
    .map((rule) => {
      const values = rule.values;

      // Extract operator - could be at 'operator', 'field0', or 'comparison'
      const operator = values.field0 || values.operator || values.comparison || 'contains';

      // Extract value - prioritize field0.0 (current UI state) over value (stale)
      const value = values['field0.0'] || values.field1 || values.size || values.value || '';

      const sieveOp = SIEVE_OPERATORS[operator] || ':contains';

      // COUNT OPERATORS
      if (operator.startsWith('count_')) {
        const countValue = values['field0.0'] || '0';

        const countOpMap: Record<string, string> = {
          count_greater: 'gt',
          count_greater_equal: 'ge',
          count_less: 'lt',
          count_less_equal: 'le',
          count_equal: 'eq',
          count_not_equal: 'ne',
        };

        const comparison = countOpMap[operator];

        return [rule.field, ':count', comparison, countValue];
      }

      // Special: exists/notexists
      if (operator === 'exists') {
        return ['exists', rule.field];
      }
      if (operator === 'not_exists') {
        return ['notexists', rule.field];
      }

      // Special: size
      if (rule.field === 'size') {
        const comparison = values.comparison || values.field0 || 'over';
        const sizeNum = values.size || values['field0.0'] || values.field1 || '0';
        const unit = values.unit || values['field0.1'] || values.field2 || 'KB';
        // Sieve units are K, M and G, and none for bytes
        return ['size', `:${comparison}`, `${sizeNum}${unit.toUpperCase().replace('B', '')}`];
      }

      // Special: body, as the decoded text (":raw" misses the encoded messages)
      if (rule.field === 'body') {
        return ['body', ':text', sieveOp, value];
      }

      if (rule.field === 'string') {
        const header = values.field0; // header name (e.g., "hello")
        const op = values.field1 || values.operator || 'contains';
        const value = values['field1.0'] || ''; // value (e.g., "bro")

        const sieveOp = op.startsWith(':') ? op : `:${op}`;

        return [header, sieveOp, value];
      }

      if (rule.field === 'message') {
        return ['message', values.field0 === 'is_not_duplicate' ? ':notis' : ':is', 'duplicate'];
      }

      if (rule.field === '.' || rule.field === 'header') {
        const headerName = (values.field0 || '').trim();
        const headerOperator = values.field1 || 'contains';

        if (headerOperator === 'exists') return ['exists', headerName];
        if (headerOperator === 'not_exists') return ['notexists', headerName];

        return [
          headerName,
          SIEVE_OPERATORS[headerOperator] || ':contains',
          values['field1.0'] || '',
        ];
      }

      if (rule.field === 'date' || rule.field === 'current_date') {
        return toDateCondition(rule);
      }

      // Standard: ["Subject", ":contains", "value"]
      return [rule.field, sieveOp, value];
    });

  const actions: SieveFilterAction[] = uiFilter.actions
    .filter((action) => action.type)
    .map((action) => {
      const vals = action.values;

      switch (action.type) {
        case 'move_to':
          return ['fileinto', vals.folder || 'INBOX'];

        case 'copy_to':
          return ['fileinto', ':copy', vals.folder || 'INBOX'];

        case 'redirect_to':
          return ['redirect', vals.redirect_address || ''];
        case 'send_notification': {
          const notifyArgs: unknown[] = ['notify'];

          // Add importance
          if (vals.importance) {
            notifyArgs.push(':importance', vals.importance);
          }

          // Add message
          if (vals.notification_message) {
            notifyArgs.push(':message', vals.notification_message);
          }

          // Add from
          if (vals.notification_sender) {
            notifyArgs.push(':from', vals.notification_sender);
          }

          // Add options (if any additional headers needed)
          if (vals.notification_options) {
            notifyArgs.push(':options', vals.notification_options);
          }

          // The notification method (mailto:email)
          const notificationMethod =
            vals.notification_target === 'mailto' || vals.notification_target === 'email'
              ? `mailto:${vals.email || ''}`
              : vals.email || '';

          notifyArgs.push(notificationMethod);

          return notifyArgs;
        }
        case 'reply_with_message': {
          const vacationArgs: unknown[] = ['vacation'];

          if (vals.message_subject) {
            vacationArgs.push(':subject', vals.message_subject);
          }
          if (vals.how_often_send_message) {
            vacationArgs.push(':days', parseInt(vals.how_often_send_message as string, 10) || 7);
          }

          if (vals.reply_sender_address) {
            vacationArgs.push(':from', vals.reply_sender_address);
          }
          if (vals.my_email_address) {
            vacationArgs.push(':addresses', vals.my_email_address);
          }

          vacationArgs.push(':mime', vals.message_body || '');

          return vacationArgs;
        }

        case 'set_variable': {
          const setArgs: unknown[] = ['set'];

          // Map UI flags to Sieve modifiers
          if (vals.lower_case) setArgs.push(':lower');
          if (vals.upper_case) setArgs.push(':upper');
          if (vals.first_character_lower_case) setArgs.push(':lowerfirst');
          if (vals.first_character_upper_case) setArgs.push(':upperfirst');
          if (vals.quote) setArgs.push(':quotewildcard'); // Standard Sieve uses :quotewildcard
          if (vals.length) setArgs.push(':length');
          if (vals.special_characters) setArgs.push(':encodeurl'); // Assuming this maps to URL encoding

          // Add Name and Value (Order is standard: set [MODS] "name" "value")
          setArgs.push(vals.variable_name || 'variable');
          setArgs.push(vals.variable_value || '');

          return setArgs;
        }

        case 'send_copy_to':
          return ['redirect', ':copy', vals.copy_to_address || ''];

        case 'delete_message':
          return ['discard'];

        case 'discard_with_message':
          return ['reject', vals.discard_message_body || 'Message rejected'];
        case 'keep_in_inbox':
          return ['keep'];

        case 'stop_rules':
          return ['stop'];

        case 'set_flags':
        case 'add_flags':
        case 'remove_flags': {
          const flags: unknown[] = [];
          if (vals.read) flags.push('\\Seen');
          if (vals.answered) flags.push('\\Answered');
          if (vals.flagged) flags.push('\\Flagged');
          if (vals.deleted) flags.push('\\Deleted');
          if (vals.draft) flags.push('\\Draft');
          if (vals.custom_flag) flags.push(vals.custom_flag);

          const flagAction =
            action.type === 'set_flags'
              ? 'setflag'
              : action.type === 'add_flags'
                ? 'addflag'
                : 'removeflag';
          return [flagAction, flags];
        }

        default:
          return [action.type];
      }
    });

  // "All messages" has no rules — Sieve needs a test, so send `anyof (true)`.
  // Any rules left over from before the scope was switched are dropped.
  if (uiFilter.scope === 'all_messages') {
    return {
      name: uiFilter.name,
      enabled: uiFilter.enabled,
      match_type: 'anyof',
      conditions: [['true']],
      actions: actions,
    };
  }

  return {
    name: uiFilter.name,
    enabled: uiFilter.enabled,
    match_type: uiFilter.scope === 'all' ? 'allof' : 'anyof',
    conditions: conditions,
    actions: actions,
  };
};

// Transform API format to UI format

export const transformFromApiFormat = (apiFilter: ApiFilterInput): UIFilter => {
  const scriptContent = apiFilter.content || '';

  const rules: UIRule[] = (apiFilter.conditions || []).map(
    (rawCondition: unknown[], index: number) => {
      // Sieve condition tuples are ["field", ":operator", "value", ...] — always
      // strings in practice (the one numeric-looking case, size, is still read
      // via string methods below), so cast once here rather than per access.
      const condition = rawCondition as string[];
      const id = `rule-${index}`;

      if (condition[0] === 'exists') return toHeaderRule(id, condition[1], 'exists');
      if (condition[0] === 'notexists') return toHeaderRule(id, condition[1], 'not_exists');

      // SIZE RULE
      if (condition[0] === 'size') {
        const comparison = condition[1].replace(':', '');
        const sizeWithUnit = condition[2];
        const [, sizeNum = sizeWithUnit, unit = ''] = sizeWithUnit.match(/^(\d+)([KMG]?)$/i) || [];

        return {
          id,
          field: 'size',
          values: {
            field0: comparison,
            'field0.0': sizeNum,
            'field0.1': `${unit.toUpperCase()}B`,
            comparison,
            operator: comparison,
            value: sizeWithUnit,
          },
        };
      }

      // BODY RULE
      if (condition[0] === 'body') {
        const uiOp = toUiOperator(condition[2]);
        const value = condition[3];

        return {
          id,
          field: 'body',
          values: {
            field0: uiOp,
            'field0.0': value,
            operator: uiOp,
            value: value,
          },
        };
      }

      // DATE AND CURRENTDATE RULES: [test, ":zone", zone, operator, date part, value]
      if ((condition[0] === 'date' && condition.length === 6) || condition[0] === 'currentdate') {
        const part = condition[4];

        return {
          id,
          field: condition[0] === 'date' ? 'date' : 'current_date',
          values: {
            field0: findKey(SIEVE_DATE_PARTS, part) ?? part,
            'field0.0': toUiOperator(condition[3]),
            'field0.0.0': condition[5],
          },
        };
      }

      // Date rules used to be saved as a header check: ["date", ":contains", "year 2026"]
      if (condition[0] === 'date') {
        const [part, ...value] = condition[2].split(' ');

        return {
          id,
          field: 'date',
          values: {
            field0: part,
            'field0.0': toUiOperator(condition[1]),
            'field0.0.0': value.join(' '),
          },
        };
      }

      // MESSAGE test (duplicate detection)
      if (condition[0] === 'message') {
        const [, op, val] = condition;
        // "is not duplicate" used to be saved as `message contains ""`
        const isNotDuplicate =
          (op === ':notis' && val === 'duplicate') || (op === ':contains' && !val);

        if (isNotDuplicate || (op === ':is' && val === 'duplicate')) {
          return {
            id,
            field: 'message',
            values: { field0: isNotDuplicate ? 'is_not_duplicate' : 'is_duplicate' },
          };
        }
      }

      return toHeaderRule(id, condition[0], toUiOperator(condition[1]), condition[2]);
    }
  );

  const actions: UIAction[] = (apiFilter.actions || []).map((action: unknown[], index: number) => {
    if (action[0] === 'fileinto') {
      if (action[1] === ':copy') {
        return {
          id: `action-${index}`,
          type: 'copy_to',
          values: { folder: action[2] },
        };
      }
      return {
        id: `action-${index}`,
        type: 'move_to',
        values: { folder: action[1] },
      };
    }

    if (action[0] === 'redirect') {
      if (action[1] === ':copy') {
        return {
          id: `action-${index}`,
          type: 'send_copy_to',
          values: { copy_to_address: action[2] },
        };
      }
      return {
        id: `action-${index}`,
        type: 'redirect_to',
        values: { redirect_address: action[1] },
      };
    }

    if (action[0] === 'vacation') {
      const values: Record<string, unknown> = {};

      if (scriptContent) {
        const filterName = apiFilter.name;
        const ruleRegex = new RegExp(`# rule:${filterName}[\\s\\S]*?vacation\\s+([^;]+);`);
        const ruleMatch = scriptContent.match(ruleRegex);

        if (ruleMatch) {
          const vacationLine = ruleMatch[1];

          const subjectMatch = vacationLine.match(/:subject\s+"([^"]*)"/);
          const daysMatch = vacationLine.match(/:days\s+(\d+)/);
          const fromMatch = vacationLine.match(/:from\s+"([^"]*)"/);
          const addressesMatch = vacationLine.match(/:addresses\s+"([^"]*)"/);
          const mimeMatch = vacationLine.match(/:mime\s+"([^"]*)"/);

          if (subjectMatch) values.message_subject = subjectMatch[1];
          if (daysMatch) values.how_often_send_message = daysMatch[1];
          if (fromMatch) values.reply_sender_address = fromMatch[1];
          if (addressesMatch) values.my_email_address = addressesMatch[1];
          if (mimeMatch) values.message_body = mimeMatch[1];
        }
      }

      return { id: `action-${index}`, type: 'reply_with_message', values };
    }

    if (action[0] === 'reject') {
      return {
        id: `action-${index}`,
        type: 'discard_with_message',
        values: { discard_message_body: action[1] || '' },
      };
    }

    if (action[0] === 'set') {
      const values: Record<string, unknown> = {
        lower_case: false,
        upper_case: false,
        first_character_lower_case: false,
        first_character_upper_case: false,
        quote: false,
        length: false,
        special_characters: false,
        variable_name: '',
        variable_value: '',
      };

      // The last two arguments are always Name and Value
      const argsLen = action.length;
      if (argsLen >= 3) {
        values.variable_value = action[argsLen - 1]; // Last arg is value
        values.variable_name = action[argsLen - 2]; // Second to last is name
      }

      // Everything between index 1 and (length - 2) are modifiers
      for (let i = 1; i < argsLen - 2; i++) {
        const mod = action[i];
        if (mod === ':lower') values.lower_case = true;
        if (mod === ':upper') values.upper_case = true;
        if (mod === ':lowerfirst') values.first_character_lower_case = true;
        if (mod === ':upperfirst') values.first_character_upper_case = true;
        if (mod === ':quotewildcard') values.quote = true;
        if (mod === ':length') values.length = true;
        if (mod === ':encodeurl') values.special_characters = true;
      }

      return {
        id: `action-${index}`,
        type: 'set_variable',
        values: values,
      };
    }

    if (action[0] === 'notify') {
      const values: Record<string, unknown> = {};

      // Parse the notify command arguments
      for (let i = 1; i < action.length; i++) {
        if (action[i] === ':importance' && action[i + 1]) {
          values.importance = action[i + 1];
          i++;
        } else if (action[i] === ':message' && action[i + 1]) {
          values.notification_message = action[i + 1];
          i++;
        } else if (action[i] === ':from' && action[i + 1]) {
          values.notification_sender = action[i + 1];
          i++;
        } else if (action[i] === ':options' && action[i + 1]) {
          values.notification_options = action[i + 1];
          i++;
        } else if (typeof action[i] === 'string' && (action[i] as string).startsWith('mailto:')) {
          values.email = (action[i] as string).replace('mailto:', '');
          values.notification_target = 'mailto';
        }
      }

      return {
        id: `action-${index}`,
        type: 'send_notification',
        values,
      };
    }

    if (action[0] === 'discard') {
      return { id: `action-${index}`, type: 'delete_message', values: {} };
    }

    if (action[0] === 'keep') {
      return { id: `action-${index}`, type: 'keep_in_inbox', values: {} };
    }

    if (action[0] === 'stop') {
      return { id: `action-${index}`, type: 'stop_rules', values: {} };
    }

    if (action[0] === 'setflag' || action[0] === 'addflag' || action[0] === 'removeflag') {
      const actionType =
        action[0] === 'setflag'
          ? 'set_flags'
          : action[0] === 'addflag'
            ? 'add_flags'
            : 'remove_flags';
      const flags = action.slice(1) as string[];
      const flagValues: Record<string, unknown> = {};
      flags.forEach((flag) => {
        // Older filters have extra backslashes
        const name = flag.replace(/^\\+/, '\\');
        if (name === '\\Seen') flagValues.read = true;
        else if (name === '\\Answered') flagValues.answered = true;
        else if (name === '\\Flagged') flagValues.flagged = true;
        else if (name === '\\Deleted') flagValues.deleted = true;
        else if (name === '\\Draft') flagValues.draft = true;
        else flagValues.custom_flag = flag;
      });
      return { id: `action-${index}`, type: actionType, values: flagValues };
    }

    return { id: `action-${index}`, type: action[0] as string, values: {} };
  });

  // `anyof (true)` reads back as no conditions — that's an "All messages" filter
  let scope: 'all' | 'any' | 'all_messages' = 'all';
  if (!apiFilter.conditions || apiFilter.conditions.length === 0) scope = 'all_messages';
  else if (apiFilter.match_type === 'allof') scope = 'all';
  else if (apiFilter.match_type === 'anyof') scope = 'any';

  return {
    name: apiFilter.name,
    enabled: !apiFilter.disabled,
    scope,
    rules: rules.length > 0 ? rules : [{ id: '1', field: '', values: {} }],
    actions: actions.length > 0 ? actions : [{ id: '1', type: '', values: {} }],
  };
};
