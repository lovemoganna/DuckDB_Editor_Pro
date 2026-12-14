import { Bool, type Data, DataType, Field, FixedSizeList, List, makeData, Map_, RecordBatch, Schema, Struct, Table } from 'apache-arrow';

// Some DuckDB-Wasm builds label bit-packed BOOLEAN buffers as byte-wide
// arrow.bool8. Probe a known pattern instead of guessing from user values.
export const booleanProbeSql = 'SELECT version() AS v, i % 2 = 0 AS bool_probe FROM range(8) t(i) ORDER BY i';

export function hasPackedBool8(probe: Table): boolean {
  return probe.schema?.fields[1]?.metadata?.get('ARROW:extension:name') === 'arrow.bool8'
    && probe.getChildAt(1)?.get(0) === 0x55;
}

// DuckDB-Wasm drops extension metadata on direct MAP keys and values.
// Only request DESCRIBE for ambiguous columns, never infer types from 0/1.
export function needsMapTypes(table: Table): boolean {
  return !!table.schema?.fields.some(({ type }) => DataType.isMap(type) &&
    [type.keyType, type.valueType].some(t => DataType.isInt(t) && t.bitWidth === 8 && t.isSigned));
}

function repairField(field: Field, logicalType = ''): Field {
  const type = field.type;
  if (field.metadata?.get('ARROW:extension:name') === 'arrow.bool8' ||
      (logicalType === 'BOOLEAN' && DataType.isInt(type) && type.bitWidth === 8 && type.isSigned)) {
    const metadata = new Map(field.metadata);
    metadata.delete('ARROW:extension:name');
    metadata.delete('ARROW:extension:metadata');
    return new Field(field.name, new Bool(), field.nullable, metadata);
  }
  if (!type.children?.length) return field;
  const children = type.children.map((child, i) => {
    if (DataType.isMap(type)) return repairField(child, logicalType);
    if (DataType.isStruct(type) && logicalType.startsWith('MAP(')) {
      const isBoolean = i === 0 ? /^MAP\(BOOLEAN,/.test(logicalType) : /,\s*BOOLEAN\)$/.test(logicalType);
      return repairField(child, isBoolean ? 'BOOLEAN' : '');
    }
    return repairField(child);
  });
  if (children.every((child, i) => child === type.children[i])) return field;
  let repaired: DataType;
  if (DataType.isList(type)) repaired = new List(children[0]);
  else if (DataType.isFixedSizeList(type)) repaired = new FixedSizeList(type.listSize, children[0]);
  else if (DataType.isStruct(type)) repaired = new Struct(children);
  else if (DataType.isMap(type)) repaired = new Map_(children[0] as Map_['children'][0], type.keysSorted);
  else return field;
  return new Field(field.name, repaired, field.nullable, field.metadata);
}

function repairData(data: Data, field: Field): Data {
  const type = field.type;
  if (type === data.type) return data;
  if (DataType.isBool(type)) {
    const { values, offset, length, nullCount, nullBitmap } = data;
    return makeData({
      type, offset, length, nullCount, nullBitmap,
      data: new Uint8Array(values.buffer, values.byteOffset, Math.ceil((offset + length) / 8)),
    });
  }
  if (!type.children?.length) return data;
  const children = data.children.map((child, i) => repairData(child, type.children[i]));
  return data.clone(type, data.offset, data.length, data.nullCount, data.buffers, children);
}

export function repairPackedBooleans(table: Table, logicalTypes: string[] = []): Table {
  const fields = table.schema?.fields;
  if (!fields) return table;
  const repaired = fields.map((field, i) => repairField(field, logicalTypes[i]));
  if (repaired.every((field, i) => field === fields[i])) return table;
  const schema = new Schema(repaired, table.schema.metadata);

  // Reuse each batch's value and validity bitmaps. No SQL replay, no
  // per-row coercion and no changes to ordinary signed 8-bit integers.
  const batches = table.batches.map(batch => {
    const children = batch.data.children.map((data, i) => repairData(data, schema.fields[i]));
    return new RecordBatch(schema, makeData({ type: new Struct(schema.fields), children, length: batch.numRows }));
  });
  return new Table(schema, batches);
}
