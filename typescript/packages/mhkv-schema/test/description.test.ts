import assert from 'node:assert/strict';
import test from 'node:test';
import { describeUnion, describeValues, distinguishesNull } from '../src/index.js';

test('a union is stored in the type of its members, or as JSON when they differ', () => {
  assert.equal(describeUnion([{ kind: 'string' }, { kind: 'string' }]).kind, 'string');
  assert.equal(describeUnion([{ kind: 'string' }, { kind: 'number' }]).kind, 'json');
  assert.deepEqual(describeUnion([{ kind: 'number' }, { acceptsNull: true }]), {
    kind: 'number',
    acceptsNull: true,
    acceptsUndefined: false,
  });
});

test('values are described by their types', () => {
  assert.equal(describeValues(['a', 'b']).kind, 'string');
  assert.equal(describeValues([1n]).kind, 'bigint');
  assert.equal(describeValues([true, 1]).kind, 'json');
  assert.equal(describeValues([]).kind, undefined);
  const description = describeValues(['a', null, undefined]);
  assert.equal(description.kind, 'string');
  assert.equal(distinguishesNull(description), true);
  assert.equal(distinguishesNull({ acceptsNull: true }), false);
  assert.equal(distinguishesNull({ acceptsNull: true, isOptional: true }), true);
});
