/**
 * Writes `src/api-docs/routes.json`: what every route does (the comment above
 * its handler) and what it answers (the handler's return type). Run it after
 * changing a route: `pnpm docs:generate`. CI runs it with `--check`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import type { RouteDoc, RouteSchema } from '../../src/api-docs/route-docs.js';

const ROOT = join(import.meta.dirname, '../..');
const OUTPUT = join(ROOT, 'src/api-docs/routes.json');
const HTTP_METHODS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete']);

const config = ts.getParsedCommandLineOfConfigFile(
  join(ROOT, 'tsconfig.json'),
  { noEmit: true, incremental: false },
  { ...ts.sys, onUnRecoverableConfigFileDiagnostic: fail },
)!;
const program = ts.createProgram(
  config.fileNames.filter((file) => file.endsWith('.controller.ts')),
  config.options,
);
const checker = program.getTypeChecker();

const routes: Record<string, RouteDoc> = {};
const missing: string[] = [];
for (const file of program.getSourceFiles()) {
  if (!file.fileName.endsWith('.controller.ts')) continue;
  for (const node of file.statements) {
    if (!ts.isClassDeclaration(node) || !node.name) continue;
    for (const member of node.members) {
      if (ts.isMethodDeclaration(member) && isRoute(member)) {
        const key = `${node.name.text}.${member.name.getText()}`;
        routes[key] = describe(member);
        if (!routes[key].summary) missing.push(key);
      }
    }
  }
}
if (missing.length > 0) {
  fail(
    `Say what these routes do, in a comment above them:\n${missing.join('\n')}`,
  );
}

const sorted = Object.fromEntries(
  Object.entries(routes).sort(([a], [b]) => (a < b ? -1 : 1)),
);
// One line per route, so a diff shows which ones changed.
const json = `{\n${Object.entries(sorted)
  .map(([key, doc]) => `${JSON.stringify(key)}: ${JSON.stringify(doc)}`)
  .join(',\n')}\n}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(OUTPUT, 'utf8').replaceAll('\r\n', '\n') !== json) {
    fail('src/api-docs/routes.json is out of date. Run `pnpm docs:generate`.');
  }
} else {
  writeFileSync(OUTPUT, json);
}
console.log(`${Object.keys(routes).length} routes documented.`);

function decorators(node: ts.MethodDeclaration) {
  return (ts.getDecorators(node) ?? []).flatMap(({ expression }) =>
    ts.isCallExpression(expression)
      ? [{ name: expression.expression.getText(), args: expression.arguments }]
      : [],
  );
}

function isRoute(node: ts.MethodDeclaration): boolean {
  return decorators(node).some(({ name }) => HTTP_METHODS.has(name));
}

/** The first line of the comment is the summary, the rest explains. */
function describe(node: ts.MethodDeclaration): RouteDoc {
  const comment = ts
    .getJSDocCommentsAndTags(node)
    .filter(ts.isJSDoc)
    .map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? '')
    .join('\n')
    // The same on Windows and in CI.
    .replaceAll('\r\n', '\n')
    .trim();
  const [summary = '', ...rest] = comment.split('\n');
  const description = rest.join('\n').trim();
  const contentType = decorators(node).find(
    ({ name, args }) =>
      name === 'Header' && /^.content-type.$/i.test(args[0]?.getText() ?? ''),
  )?.args[1];
  const fields = inputFields(node);
  const response = answer(node);
  return {
    summary: summary.trim().replace(/\.$/, ''),
    ...(description ? { description } : {}),
    ...(contentType && ts.isStringLiteral(contentType)
      ? { contentType: contentType.text }
      : {}),
    ...(Object.keys(fields).length > 0 ? { fields } : {}),
    ...(response ? { response } : {}),
  };
}

/** Comments beside the fields of the input schemas, as `buyNow.quantity`. */
function inputFields(node: ts.MethodDeclaration): Record<string, string> {
  const fields: Record<string, string> = {};
  const read = (type: ts.Type, prefix: string, depth: number) => {
    for (const field of checker.getPropertiesOfType(type)) {
      const name = prefix + field.getName();
      const comment = ts
        .displayPartsToString(field.getDocumentationComment(checker))
        .replace(/\s+/g, ' ');
      if (comment) fields[name] = comment;
      const value = checker.getNonNullableType(
        checker.getTypeOfSymbolAtLocation(field, node),
      );
      if (
        depth < 2 &&
        value.flags & ts.TypeFlags.Object &&
        !checker.isArrayType(value)
      ) {
        read(value, `${name}.`, depth + 1);
      }
    }
  };
  for (const parameter of node.parameters) {
    const isInput = (ts.getDecorators(parameter) ?? []).some((decorator) =>
      /^@(Body|Query)\(\{/.test(decorator.getText()),
    );
    if (!isInput) continue;
    const type = checker.getTypeAtLocation(parameter);
    for (const part of type.isUnion() ? type.types : [type]) {
      if (part.flags & ts.TypeFlags.Object) read(part, '', 0);
    }
  }
  return fields;
}

function answer(node: ts.MethodDeclaration): RouteSchema | undefined {
  const signature = checker.getSignatureFromDeclaration(node)!;
  const returned = checker.getReturnTypeOfSignature(signature);
  const type = checker.getAwaitedType(returned) ?? returned;
  return type.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)
    ? undefined
    : schemaOf(type, node, []);
}

/** The type as it looks after `JSON.stringify`, in OpenAPI 3.0 words. */
function schemaOf(
  type: ts.Type,
  at: ts.Node,
  parents: readonly ts.Type[],
): RouteSchema {
  const { flags } = type;
  if (type.isUnion()) return unionOf(type, at, parents);
  if (type.isStringLiteral()) return { type: 'string', enum: [type.value] };
  if (type.isNumberLiteral()) return { type: 'number', enum: [type.value] };
  if (flags & ts.TypeFlags.BooleanLiteral) {
    return { type: 'boolean', enum: [checker.typeToString(type) === 'true'] };
  }
  if (flags & ts.TypeFlags.StringLike) return { type: 'string' };
  if (flags & ts.TypeFlags.NumberLike) return { type: 'number' };
  if (flags & ts.TypeFlags.BooleanLike) return { type: 'boolean' };
  if (flags & ts.TypeFlags.Null) return { nullable: true };
  if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {};

  const name = type.getSymbol()?.getName();
  if (name === 'Date') return { type: 'string', format: 'date-time' };
  if (name === 'StreamableFile') return { type: 'string', format: 'binary' };
  // A branded string, or a type that contains itself.
  if (
    type.isIntersection() &&
    type.types.some((part) => part.flags & ts.TypeFlags.StringLike)
  ) {
    return { type: 'string' };
  }
  if (checker.isTupleType(type) || checker.isArrayType(type)) {
    const [item] = checker.getTypeArguments(type as ts.TypeReference);
    return { type: 'array', items: item ? schemaOf(item, at, parents) : {} };
  }
  if (parents.includes(type)) return { type: 'object' };
  const path = [...parents, type];

  const properties: Record<string, RouteSchema> = {};
  const required: string[] = [];
  for (const property of checker.getPropertiesOfType(type)) {
    const value = checker.getTypeOfSymbolAtLocation(property, at);
    if (checker.getSignaturesOfType(value, ts.SignatureKind.Call).length > 0) {
      continue;
    }
    properties[property.getName()] = schemaOf(value, at, path);
    const optional =
      property.flags & ts.SymbolFlags.Optional ||
      (value.isUnion() &&
        value.types.some((part) => part.flags & ts.TypeFlags.Undefined));
    if (!optional) required.push(property.getName());
  }
  const values = checker.getIndexInfosOfType(type)[0];
  return {
    type: 'object',
    ...(Object.keys(properties).length > 0 ? { properties } : {}),
    ...(required.length > 0 ? { required } : {}),
    ...(values
      ? { additionalProperties: schemaOf(values.type, at, path) }
      : {}),
  };
}

function unionOf(
  type: ts.UnionType,
  at: ts.Node,
  parents: readonly ts.Type[],
): RouteSchema {
  const parts = type.types.filter(
    (part) => !(part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)),
  );
  const nullable = parts.some((part) => part.flags & ts.TypeFlags.Null)
    ? { nullable: true }
    : {};
  const schemas: RouteSchema[] = [];
  for (const part of parts) {
    if (part.flags & ts.TypeFlags.Null) continue;
    const schema = schemaOf(part, at, parents);
    const same = schemas.find(
      (other) => other.enum && schema.enum && other.type === schema.type,
    );
    if (same) same.enum!.push(...schema.enum!);
    else if (
      !schemas.some((other) => JSON.stringify(other) === JSON.stringify(schema))
    ) {
      schemas.push(schema);
    }
  }
  // The compiler's order depends on which file it read first.
  for (const schema of schemas) schema.enum?.sort();
  schemas.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return { ...combine(schemas), ...nullable };
}

/** One readable schema for values of several types. */
function combine(schemas: RouteSchema[]): RouteSchema {
  const nullable = schemas.some((schema) => schema.nullable)
    ? { nullable: true }
    : {};
  // `{ nullable: true }` alone is the type `null`.
  const values = schemas.filter(
    (schema) => JSON.stringify(schema) !== '{"nullable":true}',
  );
  const [first] = values;
  if (!first) return nullable;
  const objects = values.every((schema) => schema.properties);
  const simple =
    first.type !== 'array' &&
    values.every((schema) => schema.type === first.type && !schema.properties);

  if (values.length === 1) {
    const full = first.type === 'boolean' && first.enum?.length === 2;
    return { ...first, ...(full ? { enum: undefined } : {}), ...nullable };
  }
  if (objects) return { ...mergeObjects(values), ...nullable };
  if (simple) {
    const all = values.flatMap((schema) => schema.enum ?? []);
    const open =
      values.some((schema) => !schema.enum) || first.type === 'boolean';
    return {
      type: first.type!,
      ...(open ? {} : { enum: [...new Set(all)] }),
      ...nullable,
    };
  }
  return { anyOf: values, ...nullable };
}

/** Every property any of them has. Required: what all of them have. */
function mergeObjects(schemas: RouteSchema[]): RouteSchema {
  const names = new Set(
    schemas.flatMap((schema) => Object.keys(schema.properties!)),
  );
  const properties: Record<string, RouteSchema> = {};
  for (const name of names) {
    const seen = new Map(
      schemas
        .flatMap((schema) => schema.properties![name] ?? [])
        .map((schema) => [JSON.stringify(schema), schema]),
    );
    properties[name] = combine([...seen.values()]);
  }
  const required = [...names].filter((name) =>
    schemas.every((schema) => schema.required?.includes(name)),
  );
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

function fail(message: unknown): never {
  console.error(
    typeof message === 'string' ? message : 'tsconfig.json cannot be read.',
  );
  process.exit(1);
}
