import type { SchemaObject } from '@nestjs/swagger';
import type { RouteSchema } from './route-docs.js';

const ID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

/** Believable values by field name, the first that fits. */
const TEXT: readonly [RegExp, string][] = [
  [/Etb$/, '1250.00'],
  [/email$/i, 'abebe@example.com'],
  [/phone$/i, '+251911234567'],
  [/^orderNumber$/, 'GIBE-2026-1001'],
  [/^txRef$/, 'GIBE-2026-1001-abc123'],
  [/(^|[a-z])(At|Until|until)$/, '2026-12-30T09:30:00.000Z'],
  [/(On|Date)$|^date$/, '2026-12-30'],
  [/(Url|url|image|logo|avatar)$/, 'https://files.example.com/picture.webp'],
  [/^(link|href)$/, '/market'],
  [/^slug$/, 'samsung-external-ssd'],
  [/^sku$/, 'GIB-SAM-T7-1TB'],
  [
    /^(fullName|customerName|accountName|contactName|driverName)$/,
    'Abebe Kebede',
  ],
  [/^(bankName)$/, 'Commercial Bank of Ethiopia'],
  [/^bankCode$/, 'cbe'],
  [/^accountNumber$/, '1000123456789'],
  [/^reason$/, 'The customer asked'],
  [/^(id|[a-zA-Z]+Id)$/, ID],
];

function textFor(name: string): string {
  return TEXT.find(([pattern]) => pattern.test(name))?.[1] ?? 'text';
}

/** The answer's schema with an example on every value. */
export function withExamples(schema: RouteSchema, name = ''): SchemaObject {
  const { items, properties, additionalProperties, anyOf, ...rest } = schema;
  const result = { ...rest } as SchemaObject;
  if (items) result.items = withExamples(items, name.replace(/s$/, ''));
  if (anyOf) result.anyOf = anyOf.map((part) => withExamples(part, name));
  if (additionalProperties) {
    result.additionalProperties = withExamples(additionalProperties);
  }
  if (properties) {
    result.properties = Object.fromEntries(
      Object.entries(properties).map(([key, value]) => [
        key,
        withExamples(value, key),
      ]),
    );
  }
  if (schema.type === 'string' && !schema.enum && !schema.format) {
    result.example = textFor(name);
  }
  return result;
}

/** A body with only the required fields. */
export function exampleInput(schema: SchemaObject, name = ''): unknown {
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  const [choice] = schema.oneOf ?? schema.anyOf ?? [];
  if (choice) return exampleInput(choice as SchemaObject, name);
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        (schema.required ?? []).map((key) => [
          key,
          exampleInput(schema.properties![key] as SchemaObject, key),
        ]),
      );
    case 'array':
      return [exampleInput(schema.items as SchemaObject, name)];
    case 'integer':
    case 'number':
      return schema.minimum ?? 1;
    case 'boolean':
      return true;
    default:
      return schema.format === 'uuid' ? ID : textFor(name);
  }
}
