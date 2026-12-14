import { describe, expect, it } from 'vitest';
import { indentResultJson, isJsonContainer } from './resultJson';

describe('SQL JSON cell presentation', () => {
  it('keeps original numbers, member order, duplicate names and escapes', () => {
    const source = '{"id":9007199254740993,"n":1.2300,"n":-5.200e+08,"value":"a, b: \\"[{}]\\""}';
    expect(isJsonContainer(source)).toBe(true);
    expect(indentResultJson(source)).toBe([
      '{',
      '  "id": 9007199254740993,',
      '  "n": 1.2300,',
      '  "n": -5.200e+08,',
      '  "value": "a, b: \\"[{}]\\""',
      '}',
    ].join('\n'));
  });

  it('preserves embedded whitespace and empty collections', () => {
    const source = '  [{"name":"  a   b  ","child":{}},[],null,false] ';
    expect(isJsonContainer(source)).toBe(true);
    expect(JSON.parse(indentResultJson(source))).toEqual(JSON.parse(source));
    expect(indentResultJson(source)).toContain('"child": {}');
  });

  it('does not identify plain text or incomplete JSON as an object', () => {
    for (const value of ['[internal]', '{x}', '[1,]', 'PROJECTION', 'null', '42']) {
      expect(isJsonContainer(value)).toBe(false);
    }
  });
});

