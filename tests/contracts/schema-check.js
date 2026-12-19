'use strict';

// Test-only interpreter for the vocabulary used by the local schema fixtures.
// No network resolution, engine imports or implicit support for new keywords.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const documents = new Map();
for (const name of ['request', 'observation', 'scenario', 'decision', 'replay']) {
  const file = name + '.schema.json';
  const schema = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../core/schemas', file), 'utf8'));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schema.$id, 'https://tierdecay.dev/schemas/' + file);
  documents.set(file, schema);
}

const supported = new Set(('$schema $id $ref $defs type required properties additionalProperties ' +
  'pattern format enum const minimum maximum minLength items allOf if then').split(' '));

function matches(value, rule, doc) {
  for (const key of Object.keys(rule)) assert.ok(supported.has(key), 'unsupported keyword: ' + key);
  if (rule.$ref) {
    const [file, fragment] = rule.$ref.split('#');
    const target = file ? documents.get(file) : doc;
    assert.ok(target, 'unknown document: ' + file);
    const sub = fragment ? fragment.split('/').slice(1).reduce((s, key) => s[key], target) : target;
    assert.ok(sub, 'unresolved reference: ' + rule.$ref);
    if (!matches(value, sub, target)) return false;
  }
  const object = value !== null && typeof value === 'object' && !Array.isArray(value);
  if (rule.type === 'object' ? !object : rule.type === 'array' ? !Array.isArray(value)
    : rule.type === 'integer' ? !Number.isInteger(value) : rule.type && typeof value !== rule.type) return false;
  if (rule.enum && !rule.enum.includes(value)) return false;
  if (Object.hasOwn(rule, 'const') && rule.const !== value) return false;
  if (typeof value === 'string') {
    if (value.length < rule.minLength || (rule.pattern && !new RegExp(rule.pattern).test(value))) return false;
    if (rule.format) {
      assert.equal(rule.format, 'date');
      const date = new Date(value + 'T00:00:00Z');
      if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return false;
    }
  }
  if (typeof value === 'number' && (!Number.isFinite(value) || value < rule.minimum || value > rule.maximum)) return false;
  if (object) {
    if (rule.required?.some(key => !Object.hasOwn(value, key))) return false;
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(rule.properties || {}, key)) {
        if (!matches(value[key], rule.properties[key], doc)) return false;
      } else if (rule.additionalProperties === false) return false;
    }
  }
  if (rule.items && Array.isArray(value) && !value.every(v => matches(v, rule.items, doc))) return false;
  if (rule.allOf && !rule.allOf.every(r => matches(value, r, doc))) return false;
  return !rule.if || !matches(value, rule.if, doc) || matches(value, rule.then, doc);
}

module.exports = (name, value) => {
  const schema = documents.get(name + '.schema.json');
  assert.ok(schema, 'unknown schema: ' + name);
  return matches(value, schema, schema);
};
