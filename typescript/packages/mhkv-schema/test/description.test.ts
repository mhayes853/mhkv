import { expect, test } from 'vitest';
import { describeUnion, describeValues, distinguishesNull } from '../src/index.js';

test('a union is stored in the type of its members, or as JSON when they differ', () => {
  expect(describeUnion([{ kind: 'string' }, { kind: 'string' }]).kind).toBe('string');
  expect(describeUnion([{ kind: 'string' }, { kind: 'number' }]).kind).toBe('json');
  expect(describeUnion([{ kind: 'number' }, { acceptsNull: true }])).toStrictEqual({
    kind: 'number',
    acceptsNull: true,
    acceptsUndefined: false,
  });
});

test('values are described by their types', () => {
  expect(describeValues(['a', 'b']).kind).toBe('string');
  expect(describeValues([1n]).kind).toBe('bigint');
  expect(describeValues([true, 1]).kind).toBe('json');
  expect(describeValues([]).kind).toBeUndefined();
  const description = describeValues(['a', null, undefined]);
  expect(description.kind).toBe('string');
  expect(distinguishesNull(description)).toBe(true);
  expect(distinguishesNull({ acceptsNull: true })).toBe(false);
  expect(distinguishesNull({ acceptsNull: true, isOptional: true })).toBe(true);
});
