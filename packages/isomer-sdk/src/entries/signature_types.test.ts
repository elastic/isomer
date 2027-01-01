/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// A type is public exactly when a public signature names it: every named type
// declared in this package that an entry's export names directly, in a
// parameter, return, member, base, or annotation, is exported by some entry.
// The entry split checks placement; this guard only checks that an entry exports it.

const src = resolve(import.meta.dirname, '..');
const entries = [
  ...readdirSync(import.meta.dirname)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => resolve(import.meta.dirname, name)),
  resolve(src, 'author/index.ts'),
  resolve(src, 'testing/index.ts'),
];

// Deliberately unexported. Each Slack block interface is named by
// `SlackBlockOf<'section'>` and so on, and each element by `SlackElementOf`.
// The rest compute a type from a type argument and mean nothing named alone.
const allowed = new Set([
  'SlackActionsBlock',
  'SlackContainerBlock',
  'SlackContextBlock',
  'SlackDataTableBlock',
  'SlackDataVisualizationBlock',
  'SlackDividerBlock',
  'SlackHeaderBlock',
  'SlackImageBlock',
  'SlackLayoutBlock',
  'SlackMarkdownBlock',
  'SlackNarrowableElement',
  'SlackRichTextBlock',
  'SlackSectionBlock',
  'SlackTableBlock',
  'SlackVideoBlock',

  'ArrayItem',
  'AuthorPropsFor',
  'ChildBrandedKeys',
  'ChildProps',
  'ItemSchema',
  'LiteralType',
  'MembersOf',
  'MethodRenderer',
  'NodeOf',
  'WithExamples',
  'ZodInputOf',
]);

const program = () => {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    resolve(src, '..', 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
  );
  if (!parsed) {
    throw new Error('Cannot read the SDK tsconfig.json');
  }
  return ts.createProgram(entries, { ...parsed.options, noEmit: true });
};

const isOwn = (declaration: ts.Declaration): boolean => {
  const file = declaration.getSourceFile().fileName;
  return file.startsWith(src + sep) && !file.endsWith('.test.ts');
};

const isNamedType = (symbol: ts.Symbol): boolean =>
  (symbol.flags &
    (ts.SymbolFlags.Interface |
      ts.SymbolFlags.TypeAlias |
      ts.SymbolFlags.Class |
      ts.SymbolFlags.Enum)) !==
  0;

const unexportedSignatureTypes = (hidden: readonly string[] = []): string[] => {
  const prog = program();
  const checker = prog.getTypeChecker();
  const resolveAlias = (symbol: ts.Symbol): ts.Symbol =>
    symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;

  const exported = new Map<ts.Symbol, string[]>();
  for (const entry of entries) {
    const file = prog.getSourceFile(entry)!;
    const module = checker.getSymbolAtLocation(file)!;
    const name = relative(src, entry);
    for (const symbol of checker.getExportsOfModule(module)) {
      const target = resolveAlias(symbol);
      if (hidden.includes(target.name)) {
        continue;
      }
      exported.set(target, [...(exported.get(target) ?? []), name]);
    }
  }

  const missing = new Map<string, Set<string>>();
  const note = (symbol: ts.Symbol, from: string) => {
    if (exported.has(symbol) || allowed.has(symbol.name)) {
      return;
    }
    const declarations = symbol.declarations ?? [];
    if (!isNamedType(symbol) || !declarations.some(isOwn)) {
      return;
    }
    const site = missing.get(symbol.name) ?? new Set();
    site.add(from);
    missing.set(symbol.name, site);
  };

  const visitType = (node: ts.Node, from: string): void => {
    let name: ts.Node | undefined;
    if (ts.isTypeReferenceNode(node)) {
      name = node.typeName;
    } else if (ts.isExpressionWithTypeArguments(node)) {
      name = node.expression;
    }
    if (name) {
      const symbol = checker.getSymbolAtLocation(name);
      if (symbol) {
        note(resolveAlias(symbol), from);
      }
    }
    ts.forEachChild(node, (child) => visitType(child, from));
  };

  const visitSignature = (
    node: ts.SignatureDeclarationBase,
    from: string
  ): void => {
    node.typeParameters?.forEach((parameter) => visitType(parameter, from));
    node.parameters.forEach((parameter) => {
      if (parameter.type) {
        visitType(parameter.type, from);
      }
    });
    if (node.type) {
      visitType(node.type, from);
    }
  };

  // An inferred type has no syntax to walk, so name it from the checker.
  const visitInferred = (type: ts.Type, from: string): void => {
    const symbol = type.aliasSymbol ?? type.getSymbol();
    if (symbol) {
      note(symbol, from);
    }
  };

  // An unannotated value: walk the functions and object literals it is built
  // from, so `md.strong`'s parameters count as `md`'s signature.
  const visitExpression = (node: ts.Expression, from: string): void => {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      visitSignature(node, from);
      if (!node.type) {
        const signature = checker.getSignatureFromDeclaration(node);
        if (signature) {
          visitInferred(checker.getReturnTypeOfSignature(signature), from);
        }
      }
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isPropertyAssignment(property)) {
          visitExpression(property.initializer, from);
        } else if (
          ts.isMethodDeclaration(property) ||
          ts.isGetAccessorDeclaration(property)
        ) {
          visitSignature(property, from);
        }
      }
    } else if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      visitType(node.type, from);
      visitExpression(node.expression, from);
    } else if (ts.isParenthesizedExpression(node)) {
      visitExpression(node.expression, from);
    } else {
      visitInferred(checker.getTypeAtLocation(node), from);
    }
  };

  const visitDeclaration = (node: ts.Declaration, from: string): void => {
    if (ts.isFunctionDeclaration(node)) {
      visitSignature(node, from);
      if (!node.type) {
        const signature = checker.getSignatureFromDeclaration(node);
        if (signature) {
          visitInferred(checker.getReturnTypeOfSignature(signature), from);
        }
      }
    } else if (ts.isVariableDeclaration(node)) {
      if (node.type) {
        visitType(node.type, from);
      } else if (node.initializer) {
        visitExpression(node.initializer, from);
      }
    } else if (
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node)
    ) {
      ts.forEachChild(node, (child) => {
        if (!ts.isIdentifier(child)) {
          visitType(child, from);
        }
      });
    } else if (ts.isClassDeclaration(node)) {
      node.heritageClauses?.forEach((clause) => visitType(clause, from));
      for (const member of node.members) {
        const modifiers = ts.getCombinedModifierFlags(member);
        if (
          modifiers &
          (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)
        ) {
          continue;
        }
        if (ts.isPropertyDeclaration(member) && member.type) {
          visitType(member.type, from);
        } else if (
          ts.isMethodDeclaration(member) ||
          ts.isConstructorDeclaration(member) ||
          ts.isGetAccessorDeclaration(member)
        ) {
          visitSignature(member, from);
        }
      }
    }
  };

  for (const [symbol, from] of exported) {
    for (const declaration of symbol.declarations ?? []) {
      if (isOwn(declaration)) {
        visitDeclaration(declaration, `${from[0]}: ${symbol.name}`);
      }
    }
  }

  return [...missing]
    .map(([name, sites]) => `${name} (from ${[...sites].sort().join('; ')})`)
    .sort();
};

describe('entries', () => {
  // An internal barrel listed here would count as a public exporter.
  it('are exactly the package exports', () => {
    const { exports } = JSON.parse(
      readFileSync(resolve(src, '..', 'package.json'), 'utf8')
    ) as { exports: Record<string, string | { types?: string }> };
    const declared = Object.values(exports)
      .map((target) => (typeof target === 'string' ? target : target.types))
      .filter((target): target is string => target?.endsWith('.d.ts') ?? false)
      .map((target) =>
        resolve(
          src,
          target.replace(/^\.\/lib\/cjs\//, '').replace(/\.d\.ts$/, '.ts')
        )
      );
    expect([...entries].sort()).toEqual(declared.sort());
  });

  it('export every named type an exported signature names', () => {
    expect(unexportedSignatureTypes()).toEqual([]);
  }, 60_000);

  it.each([
    ['UrlSchemaOptions', 'entries/index.ts: assetUrl'],
    ['MarkdownInlineInput', 'entries/markdown.ts: md'],
    ['PreviewZoom', 'entries/index.ts: StudioPreviewProps'],
  ])(
    'report %s once no entry exports it',
    (name, from) => {
      expect(unexportedSignatureTypes([name])).toContainEqual(
        expect.stringMatching(new RegExp(`^${name} \\(from .*${from}\\b`))
      );
    },
    60_000
  );
});
