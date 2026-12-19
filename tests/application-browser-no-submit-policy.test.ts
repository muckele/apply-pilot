import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import {
  PROTECTED_ATTACHMENT_FILE_NAME_MAX_LENGTH,
  PROTECTED_ATTACHMENT_FILE_NAME_PATTERN,
  PROTECTED_BROWSER_CAPABILITY_METHODS,
  protectedBrowserWorldBootstrapSource
} from "@/lib/application-browser/protected-browser-world";

const REPOSITORY_ROOT = dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const SESSION_PATH = "lib/application-browser/protected-browser-session.ts";
const WORLD_PATH = "lib/application-browser/protected-browser-world.ts";
const PROTECTED_SOURCE_PATHS = [SESSION_PATH, WORLD_PATH] as const;
type ProtectedSourcePath = (typeof PROTECTED_SOURCE_PATHS)[number];

const BASELINE_MISMATCH_MESSAGE =
  "Protected browser source changed. Review the protected-source diff before updating the baseline.";

/*
 * Security model: these hashes deliberately seal the exact, reviewed source
 * bytes. Accidental drift fails CI, any protected-module change requires an
 * explicit baseline edit, and that edit is visible during review.
 *
 * This is not semantic analysis of arbitrary JavaScript, protection against a
 * developer intentionally changing both source and hash, or a substitute for
 * code review.
 *
 * Baseline update rule: change a digest only when its protected module changes,
 * the protected diff receives focused security review, the behavioral
 * protected-session/browser tests are green, and the baseline update is
 * included in that reviewed change. Manual editing is intentional friction.
 */
const SEALED_SOURCE_SHA256: Readonly<Record<ProtectedSourcePath, string>> = {
  [SESSION_PATH]: "746c2e16c83222d01c6995a5c179582bae3667305ae9b2a4addda3ff94865ec7",
  [WORLD_PATH]: "d262e78b41e72b53f77158b78459c59bab60c16185f4f3e904798df41dd0a2d9"
};

const EXPECTED_CAPABILITY_METHODS = [
  "handshake",
  "extract",
  "sealCandidateWriterTargets",
  "verifyCandidate",
  "writeCandidateField",
  "disposeCandidate",
  "snapshot",
  "waitForChange",
  "dispose"
] as const;

const EXPECTED_PROTECTED_SESSION_METHODS = [
  "waitUntilReady",
  "extractApplicationForm",
  "verifyCandidate",
  "writeCandidateField",
  "snapshot",
  "waitForChange",
  "subscribe",
  "retireForHuman",
  "close"
] as const;

/*
 * The protected V2 contract exports semantic labels, constraints, and option
 * labels, never live/default control contents or selection/file state. The
 * atomic writer may read current value/selection only through its exact sealed
 * native-accessor paths; direct control member reads remain prohibited.
 * Contenteditable and role-based applicant text must pass through the world's
 * node-by-node applicant-content filter, so unfiltered bulk text getters are
 * also forbidden. This is a deliberately syntactic, protected-world-only rule;
 * the exact source seal separately preserves the reviewed filtering algorithm.
 */
const PROHIBITED_PROTECTED_APPLICANT_READ_MEMBERS = [
  "value",
  "defaultValue",
  "valueAsDate",
  "valueAsNumber",
  "checked",
  "defaultChecked",
  "files",
  "selected",
  "defaultSelected",
  "selectedIndex",
  "selectedOptions",
  "textContent",
  "innerText"
] as const;

const PROHIBITED_PROTECTED_APPLICANT_STATE_ATTRIBUTES = [
  "value",
  "checked",
  "selected"
] as const;

const REMOVED_WRITER_PATHS = [
  "lib/application-browser/form-fill-dom.ts",
  "lib/application-browser/form-fill-writer.ts"
] as const;

const REMOVED_WRITER_AUTHORITY_NAMES = [
  "form-fill-dom",
  "form-fill-writer",
  "FormFillPreWriteClassification",
  "FormFillPostWriteVerification",
  "FormFillNativeWriteResult",
  "TextLikeFieldType",
  "ApplicationFormFieldWriteInput",
  "ApplicationFormFieldWriteResult",
  "trustedFormFillDomInit",
  "installTrustedFormFillDomCapability",
  "capabilityKeyForHandles",
  "graphHandles",
  "authorizeTrustedFormFillHandles",
  "classifyTextLikeControl",
  "writeNativeValueInput",
  "verifyTextLikeControl",
  "classifySelectOneControl",
  "writeNativeOptionInputChange",
  "verifySelectOneControl",
  "classifyRadioGroup",
  "verifyRadioGroup",
  "classifyCheckboxBoolean",
  "verifyCheckboxBoolean",
  "writeApplicationFormField",
  "registerTrustedFormFillGeneration",
  "armTrustedFormFillOperation"
] as const;

const PROHIBITED_EXPERIMENTAL_LITERALS = ["runImmediately", "uniqueContextId"] as const;
const EXCLUDED_SOURCE_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".superpowers",
  "docs",
  "evaluation-results",
  "node_modules",
  "output",
  "tests"
]);
const REACHABILITY_EXCLUDED_SOURCE_DIRECTORIES = new Set([
  ".git",
  ".next",
  ".superpowers",
  "node_modules"
]);

type SourceFixture = Readonly<{ path: string; source: string }>;

const COMMIT_2E_ACTIVATION_ROOTS = [
  "components/application-browser-control.tsx",
  "lib/application-browser/control-bridge.ts",
  "lib/application-browser/coordinator.ts",
  "scripts/application-browser-companion.ts"
] as const;

const COMMIT_2E_PROHIBITED_METHODS = new Map<string, string>([
  ["click", "employer click or pointer interaction"],
  ["dblclick", "employer double-click or pointer interaction"],
  ["focus", "employer focus interaction"],
  ["press", "keyboard interaction"],
  ["type", "keyboard interaction"],
  ["insertText", "keyboard interaction"],
  ["sendCharacter", "keyboard interaction"],
  ["down", "keyboard, mouse, or pointer interaction"],
  ["up", "keyboard, mouse, or pointer interaction"],
  ["move", "mouse or pointer interaction"],
  ["wheel", "mouse interaction"],
  ["tap", "touchscreen or pointer interaction"],
  ["hover", "mouse or pointer interaction"],
  ["dragTo", "mouse or pointer interaction"],
  ["check", "employer control interaction"],
  ["uncheck", "employer control interaction"],
  ["fill", "generic employer-page mutation"],
  ["selectOption", "generic employer-page mutation"],
  ["dispatchEvent", "generic employer-page event mutation"],
  ["setContent", "generic employer-page mutation"],
  ["addScriptTag", "generic employer-page evaluation or mutation"],
  ["addStyleTag", "generic employer-page mutation"],
  ["setInputFiles", "file upload interaction"],
  ["setFiles", "file chooser upload interaction"],
  ["goto", "browser navigation"],
  ["goBack", "browser navigation"],
  ["goForward", "browser navigation"],
  ["reload", "browser navigation"],
  ["newPage", "browser page or popup expansion"],
  ["evaluate", "generic employer-page evaluation"],
  ["evaluateHandle", "generic employer-page evaluation"],
  ["$eval", "generic employer-page evaluation"],
  ["$$eval", "generic employer-page evaluation"],
  ["requestSubmit", "form submission"],
  ["submit", "form submission"]
]);

type ActivationAlias = Readonly<{ method: string; capability: string }>;

function commit2EActivationAuthorityViolations(
  fixtures: readonly SourceFixture[],
  rootPaths: readonly string[] = COMMIT_2E_ACTIVATION_ROOTS
): string[] {
  const sources = new Map(fixtures.map((fixture) => [fixture.path, fixture.source]));
  const violations = new Set<string>();
  const reachable = new Set<string>();

  const normalizedRepositoryPath = (value: string): string =>
    value.replaceAll("\\", "/").replace(/^\.\//u, "");
  const isRepositoryLocalSpecifier = (specifier: string): boolean =>
    specifier.startsWith("@/") || specifier.startsWith(".");
  const resolveLocalModule = (importer: string, specifier: string): string | null => {
    let base: string;
    if (specifier.startsWith("@/")) {
      base = specifier.slice(2);
    } else if (specifier.startsWith(".")) {
      base = normalizedRepositoryPath(join(dirname(importer), specifier));
    } else {
      return null;
    }
    if (base === ".." || base.startsWith("../") || base.startsWith("/")) return null;
    const withoutRuntimeExtension = base.replace(/\.[cm]?js$/u, "");
    const candidates = /\.[cm]?[jt]sx?$/u.test(base)
      ? [base]
      : [
          ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"
        ].flatMap((extension) => [
          `${withoutRuntimeExtension}${extension}`,
          `${withoutRuntimeExtension}/index${extension}`
        ]);
    return candidates.map(normalizedRepositoryPath).find((candidate) => sources.has(candidate)) ?? null;
  };
  const runtimeImportSpecifiers = (path: string, sourceText: string): string[] => {
    const sourceFile = ts.createSourceFile(
      path,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const specifiers: string[] = [];
    const isDirectLiteralRequireCallee = (node: ts.Identifier): boolean =>
      ts.isCallExpression(node.parent) &&
      node.parent.expression === node &&
      node.parent.arguments.length === 1 &&
      ts.isStringLiteralLike(node.parent.arguments[0]);
    const isNonValueRequireName = (node: ts.Identifier): boolean => {
      const parent = node.parent;
      if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) return false;
      const namedParent = parent as ts.Node & {
        readonly name?: ts.Node;
        readonly propertyName?: ts.Node;
      };
      return (
        namedParent.name === node ||
        namedParent.propertyName === node ||
        (ts.isQualifiedName(parent) && parent.right === node) ||
        (ts.isLabeledStatement(parent) && parent.label === node) ||
        (ts.isBreakOrContinueStatement(parent) && parent.label === node)
      );
    };
    const visit = (node: ts.Node): void => {
      if (
        ts.isIdentifier(node) &&
        node.text === "require" &&
        !isDirectLiteralRequireCallee(node) &&
        !isNonValueRequireName(node)
      ) {
        const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        violations.add(
          `${path}:${location.line + 1}:${location.character + 1}: ` +
          "CommonJS require loader alias/escape is not permitted"
        );
      }
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
        const clause = node.importClause;
        const hasRuntimeBinding = clause === undefined || (
          !clause.isTypeOnly && (
            clause.name !== undefined ||
            clause.namedBindings === undefined ||
            ts.isNamespaceImport(clause.namedBindings) ||
            clause.namedBindings.elements.some((element) => !element.isTypeOnly)
          )
        );
        if (hasRuntimeBinding) specifiers.push(node.moduleSpecifier.text);
        return;
      }
      if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteralLike(node.moduleSpecifier)
      ) {
        const hasRuntimeBinding = !node.isTypeOnly && (
          node.exportClause === undefined ||
          ts.isNamespaceExport(node.exportClause) ||
          node.exportClause.elements.some((element) => !element.isTypeOnly)
        );
        if (hasRuntimeBinding) specifiers.push(node.moduleSpecifier.text);
        return;
      }
      if (
        ts.isImportEqualsDeclaration(node) &&
        !node.isTypeOnly &&
        ts.isExternalModuleReference(node.moduleReference) &&
        node.moduleReference.expression &&
        ts.isStringLiteralLike(node.moduleReference.expression)
      ) {
        specifiers.push(node.moduleReference.expression.text);
        return;
      }
      if (
        ts.isCallExpression(node) &&
        node.arguments.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        (
          node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (node.arguments.length === 1 && ts.isIdentifier(node.expression) && node.expression.text === "require")
        )
      ) {
        specifiers.push(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return specifiers;
  };
  const visitReachability = (path: string): void => {
    if (reachable.has(path)) return;
    reachable.add(path);
    const sourceText = sources.get(path);
    if (sourceText === undefined) return;
    for (const specifier of runtimeImportSpecifiers(path, sourceText)) {
      const resolved = resolveLocalModule(path, specifier);
      if (resolved !== null) {
        visitReachability(resolved);
      } else if (isRepositoryLocalSpecifier(specifier)) {
        violations.add(`${path}: unresolved repository-local runtime import ${specifier}`);
      }
    }
  };

  for (const path of rootPaths) {
    if (!sources.has(path)) violations.add(`${path}: activation authority root is missing`);
    visitReachability(path);
  }

  const unwrapExpression = (expression: ts.Expression): ts.Expression => {
    let current = expression;
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression;
    }
    return current;
  };
  const staticName = (node: ts.Node | undefined): string | null => {
    if (!node) return null;
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
    if (ts.isComputedPropertyName(node)) return staticName(node.expression);
    return null;
  };
  const memberName = (expression: ts.Expression): string | null => {
    const unwrapped = unwrapExpression(expression);
    if (ts.isPropertyAccessExpression(unwrapped)) return unwrapped.name.text;
    if (ts.isElementAccessExpression(unwrapped)) return staticName(unwrapped.argumentExpression);
    return null;
  };
  const memberReceiver = (expression: ts.Expression): ts.Expression | null => {
    const unwrapped = unwrapExpression(expression);
    return ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)
      ? unwrapExpression(unwrapped.expression)
      : null;
  };
  const directAlias = (expression: ts.Expression, aliases: ReadonlyMap<string, ActivationAlias>): ActivationAlias | null => {
    const unwrapped = unwrapExpression(expression);
    if (ts.isIdentifier(unwrapped)) return aliases.get(unwrapped.text) ?? null;
    const method = memberName(unwrapped);
    if (method !== null) {
      const capability = COMMIT_2E_PROHIBITED_METHODS.get(method);
      if (capability !== undefined) return { method, capability };
      if (method === "open") {
        const receiver = memberReceiver(unwrapped);
        if (receiver && ts.isIdentifier(receiver) && ["globalThis", "self", "window"].includes(receiver.text)) {
          return { method, capability: "browser popup expansion" };
        }
      }
      if (method === "bind" || method === "call" || method === "apply") {
        const receiver = memberReceiver(unwrapped);
        return receiver === null ? null : directAlias(receiver, aliases);
      }
    }
    return null;
  };
  const enclosingFunctionName = (node: ts.Node): string | null => {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isFunctionDeclaration(current)) return current.name?.text ?? null;
      if (ts.isMethodDeclaration(current)) return staticName(current.name);
    }
    return null;
  };
  const exactReviewedCallSite = (path: string, call: ts.CallExpression, method: string): string | null => {
    const callee = unwrapExpression(call.expression).getText();
    const firstArgument = call.arguments[0]?.getText() ?? "";
    if (
      path === "scripts/application-browser-companion.ts" &&
      method === "goto" &&
      callee === "controlPage.goto" &&
      firstArgument === "trustedUrl" &&
      enclosingFunctionName(call) === "runApplicationBrowserCompanion"
    ) return "companion controlPage.goto(trustedUrl)";
    if (
      path === "lib/application-browser/coordinator.ts" &&
      method === "goto" &&
      callee === "openingPage.goto" &&
      firstArgument === "openInput.target.url.toString()" &&
      enclosingFunctionName(call) === "open"
    ) return "coordinator openingPage.goto(frozen target)";
    if (
      path === "lib/application-browser/coordinator.ts" &&
      method === "newPage" &&
      callee === "input.context.newPage" &&
      call.arguments.length === 0 &&
      enclosingFunctionName(call) === "open"
    ) return "coordinator input.context.newPage()";
    if (
      path === "lib/application-browser/browser-runtime.ts" &&
      method === "newPage" &&
      callee === "context.newPage" &&
      call.arguments.length === 0 &&
      enclosingFunctionName(call) === "launchApplicationBrowserRuntimeWithLauncherForTest"
    ) return "browser runtime context.newPage()";
    return null;
  };
  const protocolCapability = (method: string): string | null => {
    if (method === "Runtime.evaluate" || method === "Runtime.callFunctionOn") {
      return "generic employer-page CDP evaluation";
    }
    if (method === "DOM.setFileInputFiles") return "CDP file upload interaction";
    if (method === "Page.navigate" || method === "Page.reload" || method === "Target.createTarget") {
      return "CDP navigation or page expansion";
    }
    if (method.startsWith("Input.dispatch")) return "CDP keyboard, mouse, pointer, or touch interaction";
    return null;
  };
  const isExactReviewedProtocolCall = (path: string, call: ts.CallExpression, protocolMethod: string): boolean =>
    path === "lib/application-browser/protected-browser-session.ts" &&
    unwrapExpression(call.expression).getText() === "exactCdp.send" &&
    (protocolMethod === "Runtime.evaluate" || protocolMethod === "Runtime.callFunctionOn");
  const reviewedCallSiteCounts = new Map<string, number>();

  for (const path of [...reachable].sort()) {
    const sourceText = sources.get(path);
    if (sourceText === undefined) continue;
    const sourceFile = ts.createSourceFile(
      path,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const aliases = new Map<string, ActivationAlias>();
    const addViolation = (node: ts.Node, detail: string): void => {
      const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      violations.add(`${path}:${location.line + 1}:${location.character + 1}: ${detail}`);
    };
    const rememberAlias = (name: ts.BindingName | ts.Expression, alias: ActivationAlias | null): void => {
      if (alias !== null && ts.isIdentifier(name)) aliases.set(name.text, alias);
    };
    const visit = (node: ts.Node): void => {
      if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const method = node.propertyName
          ? staticName(node.propertyName)
          : !node.dotDotDotToken && ts.isIdentifier(node.name)
            ? node.name.text
            : null;
        if (method !== null) {
          const capability = COMMIT_2E_PROHIBITED_METHODS.get(method);
          if (capability !== undefined) rememberAlias(node.name, { method, capability });
        }
      } else if (ts.isVariableDeclaration(node) && node.initializer) {
        rememberAlias(node.name, directAlias(node.initializer, aliases));
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isIdentifier(node.left)
      ) {
        rememberAlias(node.left, directAlias(node.right, aliases));
      }

      if (ts.isCallExpression(node)) {
        const expression = unwrapExpression(node.expression);
        let alias: ActivationAlias | null = null;
        if (ts.isIdentifier(expression)) {
          alias = aliases.get(expression.text) ?? null;
          if (expression.text === "eval" || expression.text === "Function") {
            alias = { method: expression.text, capability: "generic employer-page evaluation" };
          } else if (expression.text === "open") {
            alias = { method: expression.text, capability: "browser popup expansion" };
          }
        } else {
          const method = memberName(expression);
          if (method !== null && (method === "call" || method === "apply" || method === "bind")) {
            const receiver = memberReceiver(expression);
            alias = receiver === null ? null : directAlias(receiver, aliases);
          } else {
            alias = directAlias(expression, aliases);
          }
        }

        const method = alias?.method ?? memberName(expression);
        if (alias !== null) {
          const reviewedCallSite = exactReviewedCallSite(path, node, method ?? alias.method);
          if (reviewedCallSite === null) {
            addViolation(node, `prohibited ${alias.capability} via ${alias.method}`);
          } else {
            const count = (reviewedCallSiteCounts.get(reviewedCallSite) ?? 0) + 1;
            reviewedCallSiteCounts.set(reviewedCallSite, count);
            if (count > 1) {
              addViolation(node, `reviewed navigation call site may appear only once: ${reviewedCallSite}`);
            }
          }
        }

        const directMethod = memberName(expression);
        const receiver = memberReceiver(expression);
        if (
          directMethod === "get" &&
          receiver &&
          ts.isIdentifier(receiver) &&
          receiver.text === "Reflect"
        ) {
          const reflectedMethod = staticName(node.arguments[1]);
          const capability = reflectedMethod === null
            ? undefined
            : COMMIT_2E_PROHIBITED_METHODS.get(reflectedMethod);
          if (reflectedMethod !== null && capability !== undefined) {
            addViolation(node, `prohibited reflected ${capability} via ${reflectedMethod}`);
          }
        }
        if (
          directMethod === "apply" &&
          receiver &&
          ts.isIdentifier(receiver) &&
          receiver.text === "Reflect" &&
          node.arguments[0]
        ) {
          const reflectedAlias = directAlias(node.arguments[0], aliases);
          if (reflectedAlias !== null) {
            addViolation(node, `prohibited reflected ${reflectedAlias.capability} via ${reflectedAlias.method}`);
          }
        }
        if (
          directMethod === "on" ||
          directMethod === "once" ||
          directMethod === "waitForEvent" ||
          directMethod === "expectEvent"
        ) {
          const eventName = staticName(node.arguments[0]);
          if (eventName === "filechooser") addViolation(node, "prohibited file chooser authority");
          if (eventName === "popup") addViolation(node, "prohibited popup authority");
        }
        if (
          directMethod === "send" &&
          node.arguments[0] &&
          ts.isStringLiteralLike(node.arguments[0])
        ) {
          const protocolMethod = node.arguments[0].text;
          const capability = protocolCapability(protocolMethod);
          if (capability !== null && !isExactReviewedProtocolCall(path, node, protocolMethod)) {
            addViolation(node, `prohibited ${capability} via ${protocolMethod}`);
          }
        }
      } else if (ts.isNewExpression(node)) {
        const constructor = unwrapExpression(node.expression);
        if (ts.isIdentifier(constructor) && constructor.text === "Function") {
          addViolation(node, "prohibited generic employer-page evaluation via Function");
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return [...violations].sort();
}

function productionInspectionAuthorityViolations(
  fixtures: readonly SourceFixture[],
  rootPath = "scripts/application-browser-companion.ts"
): string[] {
  const sources = new Map(fixtures.map((fixture) => [fixture.path, fixture.source]));
  const forbiddenIdentifiers = new Set([
    "extractSafeApplicationForm",
    "SafeApplicationFormExtraction",
    "SafeDomFieldReference",
    "createPageSemanticObserver",
    "OwnedFormSemanticObserver",
    "ElementHandle",
    "isHandleAttached"
  ]);
  const violations = new Set<string>();
  const reachable = new Set<string>();

  if (!sources.has(rootPath)) {
    violations.add(`${rootPath}: production inspection graph root is missing`);
  }

  const normalizedRepositoryPath = (value: string): string =>
    value.replaceAll("\\", "/").replace(/^\.\//u, "");

  const isRepositoryLocalSpecifier = (specifier: string): boolean =>
    specifier.startsWith("@/") || specifier.startsWith(".");

  const resolveLocalModule = (importer: string, specifier: string): string | null => {
    let base: string;
    if (specifier.startsWith("@/")) {
      base = specifier.slice(2);
    } else if (specifier.startsWith(".")) {
      base = normalizedRepositoryPath(join(dirname(importer), specifier));
    } else {
      return null;
    }
    if (base === ".." || base.startsWith("../") || base.startsWith("/")) return null;
    const withoutRuntimeExtension = base.replace(/\.[cm]?js$/u, "");
    const candidates = /\.[cm]?[jt]sx?$/u.test(base)
      ? [base]
      : [
          `${withoutRuntimeExtension}.ts`,
          `${withoutRuntimeExtension}.tsx`,
          `${withoutRuntimeExtension}/index.ts`,
          `${withoutRuntimeExtension}/index.tsx`
        ];
    return candidates.map(normalizedRepositoryPath).find((candidate) => sources.has(candidate)) ?? null;
  };

  const importedSpecifiers = (path: string, sourceText: string): string[] => {
    const sourceFile = ts.createSourceFile(
      path,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const specifiers: string[] = [];
    const visit = (node: ts.Node): void => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteralLike(node.moduleSpecifier)
      ) {
        specifiers.push(node.moduleSpecifier.text);
      } else if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference) &&
        node.moduleReference.expression &&
        ts.isStringLiteralLike(node.moduleReference.expression)
      ) {
        specifiers.push(node.moduleReference.expression.text);
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteralLike(node.argument.literal)
      ) {
        specifiers.push(node.argument.literal.text);
      } else if (
        ts.isCallExpression(node) &&
        node.arguments.length >= 1 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        if (
          node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (
            node.arguments.length === 1 &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === "require"
          )
        ) {
          specifiers.push(node.arguments[0].text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return specifiers;
  };

  const visitReachability = (path: string): void => {
    if (reachable.has(path)) return;
    reachable.add(path);
    const sourceText = sources.get(path);
    if (sourceText === undefined) return;
    for (const specifier of importedSpecifiers(path, sourceText)) {
      const resolved = resolveLocalModule(path, specifier);
      if (resolved) {
        visitReachability(resolved);
      } else if (isRepositoryLocalSpecifier(specifier)) {
        violations.add(`${path}: unresolved repository-local import ${specifier}`);
      }
    }
  };
  visitReachability(rootPath);

  for (const path of [...reachable].sort()) {
    const sourceText = sources.get(path);
    if (sourceText === undefined) continue;
    if (path === "lib/application-browser/form-inspection-dom.ts") {
      violations.add(`${path}: reachable legacy inspection module form-inspection-dom.ts`);
    }
    const sourceFile = ts.createSourceFile(
      path,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const inspect = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && forbiddenIdentifiers.has(node.text)) {
        violations.add(`${path}: forbidden inspection authority ${node.text}`);
      }
      if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const propertyName = node.propertyName;
        const member = propertyName
          ? ts.isIdentifier(propertyName) || ts.isStringLiteralLike(propertyName)
            ? propertyName.text
            : ts.isComputedPropertyName(propertyName) &&
                ts.isStringLiteralLike(propertyName.expression)
              ? propertyName.expression.text
              : null
          : !node.dotDotDotToken && ts.isIdentifier(node.name)
            ? node.name.text
            : null;
        if (member === "evaluate" || member === "evaluateHandle") {
          violations.add(`${path}: forbidden inspection authority .${member}`);
        }
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const member = ts.isPropertyAccessExpression(node)
          ? node.name.text
          : node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)
            ? node.argumentExpression.text
            : null;
        if (member === "evaluate" || member === "evaluateHandle") {
          violations.add(`${path}: forbidden inspection authority .${member}`);
        }
      }
      if (ts.isCallExpression(node)) {
        let method: string | null = null;
        if (ts.isPropertyAccessExpression(node.expression)) {
          method = node.expression.name.text;
        } else if (
          ts.isElementAccessExpression(node.expression) &&
          node.expression.argumentExpression &&
          ts.isStringLiteralLike(node.expression.argumentExpression)
        ) {
          method = node.expression.argumentExpression.text;
        }
        if (method === "evaluate" || method === "evaluateHandle") {
          violations.add(`${path}: forbidden inspection call .${method}()`);
        }
      }
      ts.forEachChild(node, inspect);
    };
    inspect(sourceFile);
  }

  return [...violations].sort();
}

function repositoryPath(path: string): string {
  return join(REPOSITORY_ROOT, path);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function assertSealedSource(path: ProtectedSourcePath, bytes: Uint8Array): void {
  const actual = sha256(bytes);
  assert.equal(
    actual,
    SEALED_SOURCE_SHA256[path],
    BASELINE_MISMATCH_MESSAGE + "\nFile: " + path +
      "\nExpected SHA-256: " + SEALED_SOURCE_SHA256[path] +
      "\nActual SHA-256: " + actual
  );
}

function oneByteChanged(bytes: Uint8Array): Uint8Array {
  assert.ok(bytes.byteLength > 0, "protected source fixture must not be empty");
  const changed = Buffer.from(bytes);
  changed[0] ^= 1;
  return changed;
}

function assertExactCapabilityMethods(methods: readonly string[]): void {
  assert.deepEqual(
    [...methods],
    [...EXPECTED_CAPABILITY_METHODS],
    "Protected browser capability methods must match the exact reviewed V2 allowlist."
  );
}

function protectedSessionPublicMethods(sourceText: string): string[] {
  const source = ts.createSourceFile(SESSION_PATH, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declaration = source.statements.find((statement): statement is ts.TypeAliasDeclaration =>
    ts.isTypeAliasDeclaration(statement) &&
    statement.name.text === "ProtectedApplicationBrowserSession" &&
    Boolean(statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
  );
  if (!declaration) assert.fail("Exported ProtectedApplicationBrowserSession type alias is missing.");
  const wrapper = declaration.type;
  if (
    !ts.isTypeReferenceNode(wrapper) ||
    !ts.isIdentifier(wrapper.typeName) ||
    wrapper.typeName.text !== "Readonly" ||
    wrapper.typeArguments?.length !== 1
  ) {
    assert.fail("ProtectedApplicationBrowserSession must remain a direct Readonly type literal.");
  }
  const surface = wrapper.typeArguments[0];
  if (!ts.isTypeLiteralNode(surface)) {
    assert.fail("ProtectedApplicationBrowserSession must remain a direct Readonly type literal.");
  }
  return surface.members.map((member) => {
    if (!ts.isMethodSignature(member) || !member.name) {
      assert.fail("ProtectedApplicationBrowserSession may contain only direct method signatures.");
    }
    if (ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name)) return member.name.text;
    assert.fail("ProtectedApplicationBrowserSession method names must be static.");
  });
}

function protectedWorldApplicantReadViolations(sourceText: string): string[] {
  const prohibitedMembers = new Set<string>(PROHIBITED_PROTECTED_APPLICANT_READ_MEMBERS);
  const prohibitedAttributes = new Set<string>(PROHIBITED_PROTECTED_APPLICANT_STATE_ATTRIBUTES);
  const source = ts.createSourceFile(
    WORLD_PATH,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const violations = new Set<string>();

  const staticName = (node: ts.Node | undefined): string | null => {
    if (!node) return null;
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
    if (ts.isComputedPropertyName(node)) return staticName(node.expression);
    return null;
  };
  const memberName = (node: ts.Expression): string | null => {
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node)) return staticName(node.argumentExpression);
    return null;
  };
  const isInsideAtomicWriter = (node: ts.Node): boolean => {
    for (let current: ts.Node | undefined = node; current; current = current.parent) {
      if (ts.isMethodDeclaration(current)) {
        return staticName(current.name) === "writeCandidateField";
      }
    }
    return false;
  };
  const isApprovedProposalValueRead = (node: ts.Expression): boolean => {
    if (!ts.isPropertyAccessExpression(node) || node.name.text !== "value" || !isInsideAtomicWriter(node)) {
      return false;
    }
    let proposal: ts.Expression = node.expression;
    while (
      ts.isAsExpression(proposal) ||
      ts.isTypeAssertionExpression(proposal) ||
      ts.isParenthesizedExpression(proposal) ||
      ts.isNonNullExpression(proposal)
    ) {
      proposal = proposal.expression;
    }
    return ts.isPropertyAccessExpression(proposal) &&
      proposal.name.text === "proposal" &&
      ts.isIdentifier(proposal.expression) &&
      proposal.expression.text === "request";
  };
  const addViolation = (node: ts.Node, detail: string): void => {
    const location = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.add(`${WORLD_PATH}:${location.line + 1}:${location.character + 1}: ${detail}`);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const member = memberName(node);
      if (member && prohibitedMembers.has(member) && !isApprovedProposalValueRead(node)) {
        addViolation(node, `prohibited applicant-current member read ${member}`);
      }
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const member = node.propertyName
        ? staticName(node.propertyName)
        : ts.isIdentifier(node.name)
          ? node.name.text
          : null;
      if (member && prohibitedMembers.has(member)) {
        addViolation(node, `prohibited applicant-current destructuring read ${member}`);
      }
    }

    if (ts.isCallExpression(node)) {
      const method = memberName(node.expression);
      if (
        method === "get" &&
        (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "Reflect"
      ) {
        const member = staticName(node.arguments[1]);
        if (member && prohibitedMembers.has(member)) {
          addViolation(node, `prohibited reflected applicant-current read ${member}`);
        }
      }

      const attributeNameArgument = method === "getAttribute" || method === "hasAttribute"
        ? node.arguments[0]
        : method === "getAttributeNS" || method === "hasAttributeNS"
          ? node.arguments[1]
          : undefined;
      const attribute = staticName(attributeNameArgument);
      if (attribute && prohibitedAttributes.has(attribute.toLowerCase())) {
        addViolation(node, `prohibited applicant-state attribute read ${attribute.toLowerCase()}`);
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...violations].sort();
}

const WRITER_ONLY_CURRENT_INTRINSICS = [
  "nativeInputValueGet",
  "nativeInputValueSet",
  "nativeInputReadOnlyGet",
  "nativeInputDisabledGet",
  "nativeInputTypeGet",
  "nativeInputCheckedGet",
  "nativeInputCheckedSet",
  "nativeInputFilesGet",
  "nativeInputFilesSet",
  "nativeInputMultipleGet",
  "nativeFileListLengthGet",
  "nativeFileListItem",
  "nativeDataTransferItemsGet",
  "nativeDataTransferFilesGet",
  "nativeDataTransferItemListAdd",
  "nativeTextAreaValueGet",
  "nativeTextAreaValueSet",
  "nativeTextAreaReadOnlyGet",
  "nativeTextAreaDisabledGet",
  "nativeSelectMultipleGet",
  "nativeSelectDisabledGet",
  "nativeOptionSelectedGet",
  "nativeOptionSelectedSet",
  "nativeOptionValueGet",
  "nativeOptionDisabledGet",
  "nativeMatches"
] as const;

function protectedWorldAtomicWriterViolations(sourceText: string): string[] {
  const source = ts.createSourceFile(
    WORLD_PATH,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const violations = new Set<string>();
  const writers: ts.MethodDeclaration[] = [];
  const writerOnlyIntrinsics = new Set<string>(WRITER_ONLY_CURRENT_INTRINSICS);
  const prohibitedCalls = new Set([
    "assign", "back", "blur", "check", "click", "dispatchEvent", "evaluate",
    "fill", "focus", "forward", "getElementById", "getElementsByClassName",
    "getElementsByName", "getElementsByTagName", "getRootNode", "go", "hover",
    "matches", "navigate", "open", "press", "querySelector", "querySelectorAll",
    "reload", "replace", "requestSubmit", "selectOption", "setInputFiles",
    "submit", "tap", "then", "catch", "closest", "dblclick", "finally",
    "type", "uncheck", "showPicker", "createObjectURL", "postMessage"
  ]);
  const prohibitedIdentifiers = new Set([
    "BroadcastChannel", "CustomEvent", "Event", "EventSource", "Function",
    "InputEvent", "KeyboardEvent", "MouseEvent", "PointerEvent", "Promise",
    "SharedWorker", "TouchEvent", "Worker", "XMLHttpRequest", "WebSocket",
    "eval", "fetch", "queueMicrotask", "requestAnimationFrame",
    "requestIdleCallback", "sendBeacon", "setImmediate", "setInterval", "setTimeout"
  ]);
  const staticName = (node: ts.Node | undefined): string | null => {
    if (!node) return null;
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
    if (ts.isComputedPropertyName(node)) return staticName(node.expression);
    return null;
  };
  const enclosingWriter = (node: ts.Node): ts.MethodDeclaration | null => {
    for (let current: ts.Node | undefined = node; current; current = current.parent) {
      if (ts.isMethodDeclaration(current) && staticName(current.name) === "writeCandidateField") {
        return current;
      }
    }
    return null;
  };
  const memberName = (node: ts.Expression): string | null => {
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node)) return staticName(node.argumentExpression);
    return ts.isIdentifier(node) ? node.text : null;
  };
  const addViolation = (node: ts.Node, detail: string): void => {
    const location = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.add(`${WORLD_PATH}:${location.line + 1}:${location.character + 1}: ${detail}`);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node) && staticName(node.name) === "writeCandidateField") {
      writers.push(node);
      if (node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) {
        addViolation(node, "atomic writer must be synchronous");
      }
    }
    const writer = enclosingWriter(node);
    if (writer) {
      if (
        ts.isFunctionLike(node) &&
        ts.canHaveModifiers(node) &&
        ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)
      ) {
        addViolation(node, "atomic writer may not contain an async function");
      }
      if (
        (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)) &&
        node.asteriskToken
      ) {
        addViolation(node, "atomic writer may not contain a generator");
      }
      if (ts.isAwaitExpression(node) || ts.isYieldExpression(node)) {
        addViolation(node, "atomic writer may not await or yield");
      }
      if (
        (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
        ts.isIdentifier(node.expression) &&
        (node.expression.text === "Promise" || prohibitedIdentifiers.has(node.expression.text))
      ) {
        addViolation(node, `atomic writer prohibited call ${node.expression.text}`);
      }
      if (ts.isCallExpression(node)) {
        const called = memberName(node.expression);
        if (called && prohibitedCalls.has(called)) {
          addViolation(node, `atomic writer prohibited method ${called}`);
        }
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === "Promise"
        ) {
          addViolation(node, "atomic writer prohibited call Promise");
        }
      }
      if (ts.isIdentifier(node) && prohibitedIdentifiers.has(node.text)) {
        addViolation(node, `atomic writer prohibited authority ${node.text}`);
      }
    }
    if (ts.isIdentifier(node) && writerOnlyIntrinsics.has(node.text)) {
      const isDeclaration = ts.isVariableDeclaration(node.parent) && node.parent.name === node;
      const isAvailabilityCheck = ts.isTypeOfExpression(node.parent);
      if (!isDeclaration && !isAvailabilityCheck && !writer) {
        addViolation(node, `writer current-state intrinsic escaped atomic writer: ${node.text}`);
      }
      if (writer && !(
        ts.isCallExpression(node.parent) &&
        node.parent.arguments[0] === node &&
        ts.isIdentifier(node.parent.expression) &&
        node.parent.expression.text === "nativeApply"
      )) {
        addViolation(node, `writer current-state intrinsic has non-nativeApply use: ${node.text}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  if (writers.length !== 1) {
    violations.add(`${WORLD_PATH}: expected exactly one atomic writeCandidateField method`);
  } else {
    const writer = writers[0];
    const setterCounts = new Map<string, number>([
      ["nativeInputValueSet", 0],
      ["nativeTextAreaValueSet", 0],
      ["nativeOptionSelectedSet", 0],
      ["nativeInputCheckedSet", 0],
      ["nativeInputFilesSet", 0]
    ]);
    let dispatchCount = 0;
    const eventTypes: string[] = [];
    const count = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "nativeApply" &&
        ts.isIdentifier(node.arguments[0])
      ) {
        const name = node.arguments[0].text;
        if (setterCounts.has(name)) setterCounts.set(name, (setterCounts.get(name) ?? 0) + 1);
        if (name === "nativeDispatchEvent") dispatchCount += 1;
      }
      if (
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "NativeEvent"
      ) {
        const eventType = node.arguments?.[0];
        eventTypes.push(eventType && ts.isStringLiteralLike(eventType) ? eventType.text : "<dynamic>");
      }
      ts.forEachChild(node, count);
    };
    count(writer);
    // nativeInputValueSet has two call sites: the text writer's, and the location typeahead's one
    // value write (the saved city, or empty to undo it). Every other setter has exactly one.
    const expectedSetterCounts = new Map<string, number>([["nativeInputValueSet", 2]]);
    for (const [name, countValue] of setterCounts) {
      const expected = expectedSetterCounts.get(name) ?? 1;
      if (countValue !== expected) {
        violations.add(`${WORLD_PATH}: atomic writer must contain exactly ${expected === 1 ? "one" : expected} ${name} call site${expected === 1 ? "" : "s"}`);
      }
    }
    // Call sites, in source order: the typeahead's value write (input), the typeahead's one
    // option activation, the react-select dropdown's keys and its one click, checkable tick
    // (input, change), file attachment (input, change), text (input, then change on Lever's own
    // hosts only), select (input, change). A
    // checkbox group repeats its pair per approved option, the activation sends its four pinned
    // events and the dropdown its pinned key pairs, at run time.
    if (dispatchCount !== 12) {
      violations.add(`${WORLD_PATH}: atomic writer must contain exactly twelve bounded event dispatch call sites`);
    }
    if (
      JSON.stringify(eventTypes) !==
      JSON.stringify(["input", "input", "change", "input", "change", "input", "change", "input", "change"])
    ) {
      violations.add(
        `${WORLD_PATH}: atomic writer event constructors must remain [input,input,change,input,change,input,change,input,change]`
      );
    }
  }
  return [...violations].sort();
}

// The owner's grant (2026-12-03): exactly one new kind of page action. Fill may activate the one
// option element of the location typeahead's own list whose text matches the saved location,
// with pointerdown, mousedown, mouseup and click on that option only. These rules pin it:
// - one dispatch call site sends a pointer or mouse event, and its target is `typeaheadOption`;
// - its event type comes from the one literal list [pointerdown, mousedown, mouseup, click];
// - `typeaheadOption` is only ever the option matchTypeaheadOption chose;
// - before each event the loop re-checks the list and isSafeTypeaheadActivation, and the click
//   is cancelled before it is sent;
// - NativeMouseEvent and NativePointerEvent are each constructed once, for that activation;
//   NativeEvent only inside the atomic writer, for its "input" and "change" events (whose order
//   the atomic-writer rules pin); no other event constructor exists;
// - the captured event intrinsics are never aliased: the constructors are only called by name,
//   nativeDispatchEvent and nativePreventDefault only applied through nativeApply, and
//   nativeDispatchEvent only inside the atomic writer;
// - every `new` names a reviewed constructor;
// - the writer's nine dispatch sites are pinned, in order, to their exact target and event; each
//   event is a const built in the same block by a captured event constructor and used nowhere
//   else (the activation's event may also be cancelled).
//
// The owner's second grant ("Yes, build all four", 2026-12-03, after the Figma trial on
// Greenhouse): a react-select dropdown. These rules pin exactly what it may send, all untrusted:
// - keys: one dispatch site, on `selectInput` (the sealed dropdown's own input) only, with a
//   KeyboardEvent built in a loop over `selectKeys`, which is one of two literal lists:
//   keydown and keyup ArrowDown (open its list), keydown and keyup Escape (close the list Fill
//   opened). Never Enter: no "Enter" literal exists anywhere in the world;
// - the pick: one dispatch site sending one `click` (NativeMouseEvent built with the literal
//   "click"), cancelled before it is sent, to `selectOption` only, which is only the option
//   matchSelectOption chose, inside a block that re-checks the list and isSafeTypeaheadActivation;
// - its typing reuses the typeahead's one value write (typeaheadSetValue);
// - (re-check R5) each key send is a statement directly under its guard `if`, with no loop
//   between; ArrowDown is sent at one place only, where Fill first starts on the dropdown; and the
//   writer's `target`, `typed`, `savedAnswer` and `savedPlace` are each a const bound only with its
//   reviewed initializer, never re-bound by a loop, parameter or destructuring;
// - (focused review, finding 4) no key send and no leaveSelect call inside a loop or a callback;
//   leaveSelect called at its four places only; Escape only under "not sent yet, and the list is
//   open", with the flag set right before it; the key loop is sendSelectKeys' own and the only
//   loop around the key event; and `request`, `liveSelect`, `selectParts` and `pending` pinned too;
// - (its fix check, N1-N7) a pending state is created only as one of the two reviewed objects and
//   changed only by the reviewed property writes (the Escape flag only right before Escape); the
//   caller's request is never written; `savedParts`, `selectOpen` and `selectValue` are pinned, and
//   both matches use `pending.savedParts`; sendSelectKeys and leaveSelect are only called, straight
//   from the writer (sendSelectKeys also from leaveSelect), never passed around.
//
// These rules are a best-effort syntax scan of one file, not a proof. They catch the plain forms
// and the indirect forms listed below (security reviews, finding 5 and re-check R3), but
// JavaScript has other ways to reach a function that a scan of names cannot see (a member read by
// a key computed at run time on an ordinary object, for one). The backstop is the SHA-256 seal in
// SEALED_SOURCE_SHA256: any change to the world's bytes, however it is written, fails CI until a
// reviewed baseline edit accepts it.
const TYPEAHEAD_ACTIVATION_TYPES = ["pointerdown", "mousedown", "mouseup", "click"] as const;
const SELECT_OPEN_KEYS = [["keydown", "ArrowDown"], ["keyup", "ArrowDown"]] as const;
const SELECT_CLOSE_KEYS = [["keydown", "Escape"], ["keyup", "Escape"]] as const;

function protectedWorldTypeaheadActivationViolations(sourceText: string): string[] {
  const source = ts.createSourceFile(WORLD_PATH, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const violations = new Set<string>();
  const addViolation = (node: ts.Node, detail: string): void => {
    const location = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.add(`${WORLD_PATH}:${location.line + 1}:${location.character + 1}: ${detail}`);
  };
  const staticName = (node: ts.Node | undefined): string | null => {
    if (!node) return null;
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
    if (ts.isComputedPropertyName(node)) return staticName(node.expression);
    return null;
  };
  const enclosingWriter = (node: ts.Node): boolean => {
    for (let current: ts.Node | undefined = node; current; current = current.parent) {
      if (ts.isMethodDeclaration(current) && staticName(current.name) === "writeCandidateField") return true;
    }
    return false;
  };
  const enclosingFor = (node: ts.Node): ts.ForOfStatement | null => {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isForOfStatement(current)) return current;
      if (ts.isFunctionLike(current)) return null;
    }
    return null;
  };
  let activationSites = 0;
  let pointerConstructors = 0;
  let mouseConstructors = 0;
  let activationTypeLists = 0;
  let optionDeclarations = 0;
  let keyboardConstructors = 0;
  let keySites = 0;
  let selectKeyLists = 0;
  let selectKeyChoices = 0;
  let selectClickSites = 0;
  let selectOptionDeclarations = 0;
  let selectInputDeclarations = 0;
  const allowedEventConstructors = new Set(["NativeEvent", "NativeMouseEvent", "NativePointerEvent", "NativeKeyboardEvent"]);
  const literalPairs = (node: ts.Expression | undefined): string => {
    const list = node && ts.isAsExpression(node) ? node.expression : node;
    if (!list || !ts.isArrayLiteralExpression(list)) return "<dynamic>";
    return JSON.stringify(list.elements.map((pair) => ts.isArrayLiteralExpression(pair)
      ? pair.elements.map((element) => ts.isStringLiteralLike(element) ? element.text : "<dynamic>")
      : "<dynamic>"));
  };
  const enclosingIf = (node: ts.Node): ts.IfStatement | null => {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isIfStatement(current)) return current;
      if (ts.isFunctionLike(current)) return null;
    }
    return null;
  };
  // Every `if` around a node, inside its function, whose then-branch holds it.
  const guardingIfs = (node: ts.Node): ts.IfStatement[] => {
    const found: ts.IfStatement[] = [];
    let child: ts.Node = node;
    for (let current: ts.Node | undefined = node.parent; current; child = current, current = current.parent) {
      if (ts.isFunctionLike(current)) break;
      if (ts.isIfStatement(current) && current.thenStatement === child) found.push(current);
    }
    return found;
  };
  // The conjuncts of an `&&` chain, as source text.
  const conjuncts = (expression: ts.Expression): string[] => {
    let inner = expression;
    while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
    if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return [...conjuncts(inner.left), ...conjuncts(inner.right)];
    }
    return [inner.getText(source)];
  };
  // An object literal's exact properties, as `name=value` source text; "<spread>" or "<other>"
  // for anything that isn't a plain property.
  const exactProperties = (node: ts.Expression | undefined): string[] => {
    if (!node || !ts.isObjectLiteralExpression(node)) return ["<not an object literal>"];
    return node.properties.map((property) => ts.isPropertyAssignment(property)
      ? `${staticName(property.name) ?? "<computed>"}=${property.initializer.getText(source)}`
      : ts.isSpreadAssignment(property) ? "<spread>" : "<other>").sort();
  };
  // The new rules' pinned names: each a single `const`, never a parameter, a destructured binding,
  // or assigned to.
  const pinnedSelectNames = new Set([
    "selectInput", "selectOption", "selectMatch", "keyEvent", "selectClick", "selectKeys",
    "selectOpenKeys", "selectCloseKeys", "sendSelectKeys", "keyType", "keyName", "leaveSelect", "leftSelect"
  ]);
  let sendSelectKeysDeclarations = 0;
  let selectOpenSends = 0;
  // Names the dropdown's page actions rest on, pinned inside the writer (re-check R5): each bound
  // only by `const`, only with one of these initializers, and only this many times. No parameter,
  // destructured binding, loop variable or catch clause there may take the name.
  const PINNED_WRITER_BINDINGS: Readonly<Record<string, Readonly<{
    initializers: readonly string[];
    count: number;
    detail: string;
    allowLet?: true;
  }>>> = {
    target: {
      initializers: ["candidate.writerTargets.get(request.normalizedFieldKey)"],
      count: 1,
      detail: "target may only be bound once in the writer, as the sealed writer target"
    },
    typed: {
      initializers: [
        'savedPlace.split(",")[0].trim()',
        'selectParts.mode === "SEARCHABLE" ? savedAnswer.split(",")[0].trim() : ""'
      ],
      count: 2,
      detail: "typed may only be the saved answer's first part, bound once for the typeahead and once for the dropdown"
    },
    savedAnswer: {
      initializers: ["(request.proposal as Readonly<{ value: string }>).value"],
      count: 1,
      detail: "savedAnswer may only be the approved proposal's value"
    },
    savedPlace: {
      initializers: ["(request.proposal as Readonly<{ value: string }>).value"],
      count: 1,
      detail: "savedPlace may only be the approved proposal's value"
    },
    // The focused review's finding 4.
    request: {
      initializers: ["value.request"],
      count: 1,
      detail: "request may only be the caller's request"
    },
    liveSelect: {
      initializers: [
        "isSelectTarget && target.control instanceof NativeHTMLInputElement ? reactSelectParts(context, target.control, (input) => nativeApply(nativeInputTypeGet, input, []) as string) : null"
      ],
      count: 1,
      detail: "liveSelect may only be the live dropdown's own parts"
    },
    selectParts: {
      initializers: ["liveSelect"],
      count: 1,
      detail: "selectParts may only be the live dropdown's own parts"
    },
    pending: {
      initializers: [
        "pendingTypeahead",
        "typeaheadContinues ? pendingAtStart : null",
        "selectContinues ? pendingSelectAtStart : null"
      ],
      count: 3,
      allowLet: true,
      detail: "pending may only be the dropdown's or the typeahead's own pending state"
    },
    // The focused review's fix check (N3, N5).
    savedParts: {
      initializers: ["placeParts(context, savedPlace)", "placeParts(context, savedAnswer)"],
      count: 2,
      detail: "savedParts may only be the saved answer's parts"
    },
    selectOpen: {
      initializers: ['[(): boolean => ariaTokenFor(context, selectInput, "aria-expanded") === "true"][0]'],
      count: 1,
      detail: "selectOpen may only read the dropdown's own aria-expanded"
    },
    selectValue: {
      initializers: ["[(): string => nativeApply(nativeInputValueGet, selectInput, []) as string][0]"],
      count: 1,
      detail: "selectValue may only read the dropdown's own value"
    }
  };
  // A fresh pending state is exactly one of the two reviewed creations, property by property (N7).
  const PENDING_CREATIONS = [
    [
      "candidateId: candidate.id", "normalizedFieldKey: target.normalizedFieldKey", "fieldFingerprint: target.fieldFingerprint",
      "input: typeaheadInput", "saved: savedPlace", "savedParts", "typed", "trustedEpoch: trustedApplicantEpoch",
      "existingElements", "namedBeforeTyping", 'phase: "TYPED"', "deadline: nativeNow() + limits.typeaheadOptionWaitMs",
      "chosenParts: null"
    ],
    [
      "candidateId: candidate.id", "normalizedFieldKey: target.normalizedFieldKey", "fieldFingerprint: target.fieldFingerprint",
      "input: selectInput", "mode: selectParts.mode", "saved: savedAnswer", "savedParts", "typed",
      "trustedEpoch: trustedApplicantEpoch", "startedAt: nativeNow()", "existingElements", 'phase: "OPENING"',
      "deadline: nativeNow() + limits.typeaheadOptionWaitMs", "chosen: null", "closeKeysSent: false", "leaving: null"
    ]
  ].map((properties) => JSON.stringify([...properties].sort()));
  // The only changes to a pending state, as `property=value` with all whitespace removed (N1).
  const PENDING_WRITES = new Set([
    'phase="ACTIVATED"', "chosenParts=match.parts", "deadline=nativeNow()+limits.typeaheadConfirmWaitMs",
    'phase="CLOSING"', "leaving=leaving",
    "deadline=Math.min(nativeNow()+limits.selectCloseWaitMs,pending.startedAt+limits.typeaheadOptionWaitMs+limits.typeaheadConfirmWaitMs+limits.selectCloseWaitMs)",
    'phase="CHOSEN"', "chosen=selectMatch", "closeKeysSent=true"
  ]);
  // The identifier an expression is rooted at ("request" for `(request.proposal as X).value`).
  const rootIdentifier = (expression: ts.Expression): string | null => {
    let current: ts.Expression = expression;
    for (;;) {
      if (ts.isIdentifier(current)) return current.text;
      if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) current = current.expression;
      else if (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isNonNullExpression(current) || ts.isTypeAssertionExpression(current)) current = current.expression;
      else return null;
    }
  };
  // The nearest function around a node.
  const nearestFunction = (node: ts.Node): ts.Node | undefined => {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isFunctionLike(current)) return current;
    }
    return undefined;
  };
  const isWriterMethod = (node: ts.Node | undefined): boolean =>
    node !== undefined && ts.isMethodDeclaration(node) && staticName(node.name) === "writeCandidateField";
  const isDeclaredArrow = (node: ts.Node | undefined, name: string): boolean => {
    const list = node?.parent;
    const access = list?.parent;
    const declaration = access?.parent;
    return (
      node !== undefined && ts.isArrowFunction(node) &&
      list !== undefined && ts.isArrayLiteralExpression(list) &&
      access !== undefined && ts.isElementAccessExpression(access) &&
      declaration !== undefined && ts.isVariableDeclaration(declaration) &&
      ts.isIdentifier(declaration.name) && declaration.name.text === name
    );
  };
  let leaveSelectCalls = 0;
  // Whether a call sits in a loop, or in a function passed to another call, inside the writer.
  const insideLoopOrCallback = (node: ts.Node): boolean => {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isMethodDeclaration(current)) return false;
      if (ts.isIterationStatement(current, false)) return true;
      if (
        ts.isFunctionLike(current) &&
        current.parent !== undefined &&
        ts.isCallExpression(current.parent) &&
        current.parent.arguments.some((argument) => argument === current)
      ) return true;
    }
    return false;
  };
  // The loops around a node, inside its own function.
  const loopsAround = (node: ts.Node): ts.IterationStatement[] => {
    const found: ts.IterationStatement[] = [];
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isFunctionLike(current)) break;
      if (ts.isIterationStatement(current, false)) found.push(current);
    }
    return found;
  };
  // The dropdown's key loop is a statement of sendSelectKeys' own body, and the only loop around
  // the key event's construction and dispatch.
  const isOwnKeyLoop = (node: ts.Node): boolean => {
    const loops = loopsAround(node);
    const loop = loops[0];
    if (loops.length !== 1 || !ts.isForOfStatement(loop) || !ts.isIdentifier(loop.expression) || loop.expression.text !== "selectKeys") {
      return false;
    }
    const body = loop.parent;
    const arrow = body?.parent;
    const list = arrow?.parent;
    const access = list?.parent;
    const declaration = access?.parent;
    return (
      body !== undefined && ts.isBlock(body) &&
      arrow !== undefined && ts.isArrowFunction(arrow) && arrow.body === body &&
      list !== undefined && ts.isArrayLiteralExpression(list) && list.elements.length === 1 &&
      access !== undefined && ts.isElementAccessExpression(access) &&
      declaration !== undefined && ts.isVariableDeclaration(declaration) &&
      ts.isIdentifier(declaration.name) && declaration.name.text === "sendSelectKeys"
    );
  };
  const pinnedWriterBindingCounts = new Map<string, Set<string>>();
  const pinnedWriterBindingTotals = new Map<string, number>();
  const KEY_EVENT_INIT = [
    "bubbles=true", "cancelable=true", "code=keyName", "composed=false", "key=keyName", "view=protectedWindow"
  ].sort();
  const SELECT_CLICK_INIT = [
    "bubbles=true", "button=0", "buttons=0", "cancelable=true",
    "clientX=optionBox.left + optionBox.width / 2", "clientY=optionBox.top + optionBox.height / 2",
    "composed=false", "detail=1", "view=protectedWindow"
  ].sort();
  const SELECT_CLICK_GUARD = [
    "selectInput.isConnected",
    "reactSelectListbox(context, selectInput, selectParts) === openList",
    "openList.contains(selectOption)",
    "isSafeTypeaheadActivation(context, selectOption, openList)"
  ];

  const pageActionMembers = new Set([
    "click", "dblclick", "focus", "blur", "submit", "requestSubmit", "showPicker", "showModal",
    "scrollIntoView", "select", "dispatchEvent", "fireEvent", "reload", "navigate", "pushState",
    "replaceState", "assign", "open", "setSelectionRange", "setRangeText", "execCommand",
    "reset", "back", "forward", "go", "close", "print", "write", "writeln", "showPopover",
    "hidePopover", "togglePopover", "requestFullscreen", "requestPointerLock", "insertAdjacentHTML",
    "setHTMLUnsafe", "innerHTML", "outerHTML", "postMessage",
    // Building or changing the page's own markup.
    "createElement", "createElementNS", "setAttribute", "setAttributeNS", "setAttributeNode",
    "removeAttribute", "toggleAttribute", "append", "appendChild", "prepend", "insertBefore",
    "after", "before", "replaceWith", "replaceChildren", "replaceChild", "removeChild", "remove",
    "insertAdjacentElement", "insertAdjacentText", "createContextualFragment", "importNode",
    "adoptNode", "cloneNode", "attachShadow"
  ]);
  // Writing one of these changes what the page shows or runs.
  const isDomWriteMember = (name: string): boolean =>
    ["textContent", "innerText", "outerText", "nodeValue"].includes(name) || /^on[a-z]+$/u.test(name);
  // Members that hand back the page's window. Only `globalThis.window` and `globalThis.top` (the
  // frame check and the capture) are read, and `.top` of the option's box.
  const windowMembers = new Set(["self", "window", "top", "parent", "frames", "globalThis", "defaultView", "opener"]);
  // The writer's dispatch sites, in source order: [target, event].
  const expectedDispatchSites = [
    ["input", "typeaheadInputEvent"],
    ["typeaheadOption", "activationEvent"],
    ["selectInput", "keyEvent"],
    ["selectOption", "selectClick"],
    ["control", "checkableInputEvent"],
    ["control", "checkableChangeEvent"],
    ["fileInput", "fileInputEvent"],
    ["fileInput", "fileChangeEvent"],
    ["target.control", "inputEvent"],
    ["target.control", "textChangeEvent"],
    ["target.control", "inputEvent"],
    ["target.control", "changeEvent"]
  ];
  const dispatchSites: Array<[string, string]> = [];
  // Events built by a captured event constructor, by name.
  const eventNames = new Set(expectedDispatchSites.map(([, event]) => event));
  // Writing one of these navigates, loads or injects markup.
  const navigationMembers = new Set([
    "location", "href", "src", "srcdoc", "action", "formAction", "innerHTML", "outerHTML", "hash",
    "pathname", "search", "host", "hostname", "protocol", "port"
  ]);
  const reviewedConstructors = new Set([
    "Array", "Map", "Set", "WeakMap", "WeakSet", "Promise", "RegExp", "TextEncoder", "NativeError",
    "NativeEvent", "NativeMouseEvent", "NativePointerEvent", "NativeKeyboardEvent", "NativeFile",
    "NativeDataTransfer", "NativeUint8Array", "NativeUint32Array", "NativeMutationObserver"
  ]);
  const capturedEventConstructors = new Set(["NativeEvent", "NativeMouseEvent", "NativePointerEvent", "NativeKeyboardEvent"]);
  const capturedEventActions = new Set(["nativeDispatchEvent", "nativePreventDefault"]);
  const pageGlobals = new Set(["globalThis", "window", "self", "top", "parent", "frames"]);
  const uiEventGlobals = new Set([
    "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "InputEvent", "SubmitEvent",
    "CustomEvent", "UIEvent", "TouchEvent", "WheelEvent", "DragEvent", "ClipboardEvent", "CompositionEvent"
  ]);
  // Security re-check R3: members that reach a prototype, a descriptor table or a getter without
  // naming the page action, and the legacy event factories.
  const reflectionMembers = new Set([
    "getOwnPropertyDescriptors", "getPrototypeOf", "setPrototypeOf", "__proto__",
    "__lookupGetter__", "__lookupSetter__", "__defineGetter__", "__defineSetter__", "constructor"
  ]);
  const isEventFactory = (name: string): boolean => name === "createEvent" || /^init[A-Za-z]*Event$/u.test(name);
  // Receivers that are the page's global object or its document, however reached.
  const globalReceiverIdentifiers = new Set([
    "globalThis", "window", "self", "top", "parent", "frames", "protectedWindow", "document"
  ]);
  const globalReceiverMembers = new Set([
    "globalThis", "window", "self", "top", "parent", "frames", "defaultView", "document", "ownerDocument"
  ]);
  const isGlobalReceiver = (node: ts.Expression): boolean =>
    (ts.isIdentifier(node) && globalReceiverIdentifiers.has(node.text)) ||
    (ts.isPropertyAccessExpression(node) && globalReceiverMembers.has(node.name.text));
  // The member a node reads: a property, a literal index, or a destructured property.
  const memberName = (node: ts.Node): string | null => {
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node)) {
      return ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : null;
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      return staticName(node.propertyName ?? node.name);
    }
    return null;
  };
  const isPrototypeRead = (node: ts.Node): boolean =>
    (ts.isPropertyAccessExpression(node) && node.name.text === "prototype") ||
    (ts.isElementAccessExpression(node) && staticName(node.argumentExpression) === "prototype");
  // An identifier used as a value: not a property name, a declared name or a type.
  const isValueIdentifier = (node: ts.Identifier): boolean => {
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
    if (
      (
        ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent) ||
        ts.isPropertySignature(parent) || ts.isMethodSignature(parent) || ts.isGetAccessorDeclaration(parent) ||
        ts.isSetAccessorDeclaration(parent) || ts.isVariableDeclaration(parent) || ts.isParameter(parent) ||
        ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isTypeAliasDeclaration(parent)
      ) &&
      parent.name === node
    ) return false;
    if (ts.isBindingElement(parent) && (parent.propertyName === node || parent.name === node)) return false;
    return !(ts.isTypeReferenceNode(parent) || ts.isQualifiedName(parent) || ts.isTypeQueryNode(parent));
  };
  // Whether an identifier names a local declared in a scope around it (a local `parent`, for one),
  // not the page's global of that name.
  const declaresName = (list: ts.VariableDeclarationList, name: string): boolean =>
    list.declarations.some((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name);
  const isLocalName = (node: ts.Identifier): boolean => {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (ts.isFunctionLike(current) && current.parameters.some((parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === node.text)) {
        return true;
      }
      if (
        (ts.isForStatement(current) || ts.isForOfStatement(current) || ts.isForInStatement(current)) &&
        current.initializer &&
        ts.isVariableDeclarationList(current.initializer) &&
        declaresName(current.initializer, node.text)
      ) return true;
      if (ts.isBlock(current) || ts.isSourceFile(current) || ts.isCaseClause(current) || ts.isDefaultClause(current)) {
        for (const statement of current.statements) {
          if (ts.isVariableStatement(statement) && declaresName(statement.declarationList, node.text)) return true;
        }
      }
    }
    return false;
  };
  const calleeName = (call: ts.CallExpression): string | null => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return callee.text;
    if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
    if (ts.isElementAccessExpression(callee)) return staticName(callee.argumentExpression);
    return null;
  };
  const visit = (node: ts.Node): void => {
    const member = memberName(node);
    if (member !== null) {
      // A page action, however it is reached: called, read, indexed by a literal or
      // destructured. The one exception is the captured dispatch.
      const isCapturedDispatch = member === "dispatchEvent" &&
        ts.isPropertyAccessExpression(node) &&
        node.expression.getText(source) === "EventTarget.prototype" &&
        ts.isVariableDeclaration(node.parent) &&
        ts.isIdentifier(node.parent.name) &&
        node.parent.name.text === "nativeDispatchEvent";
      if (pageActionMembers.has(member) && !isCapturedDispatch) addViolation(node, `prohibited page action ${member}`);
      if (isEventFactory(member)) addViolation(node, `prohibited event factory ${member}`);
      if (reflectionMembers.has(member)) addViolation(node, `prohibited reflection ${member}`);
      if (uiEventGlobals.has(member) && !ts.isBindingElement(node)) addViolation(node, `prohibited UI event ${member}`);
      if (member === "eval" || member === "Function") addViolation(node, `prohibited dynamic code ${member}`);
      if (member === "prototype" && ts.isBindingElement(node)) {
        addViolation(node, "a prototype may only be read one named member at a time");
      }
      if (windowMembers.has(member)) {
        const receiver = ts.isPropertyAccessExpression(node) ? node.expression : null;
        const isFrameCheckOrCapture = receiver !== null && ts.isIdentifier(receiver) && receiver.text === "globalThis" &&
          (member === "window" || member === "top");
        const isOptionBoxTop = receiver !== null && ts.isIdentifier(receiver) && receiver.text === "optionBox" && member === "top";
        if (!isFrameCheckOrCapture && !isOptionBoxTop) addViolation(node, `the window may not be reached through ${member}`);
      }
      // The page's location is read once, into `location`, for its protocol and hostname only.
      if (member === "location") {
        const isTheOneRead = ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "protectedWindow" &&
          ts.isVariableDeclaration(node.parent) &&
          node.parent.initializer === node &&
          ts.isIdentifier(node.parent.name) &&
          node.parent.name.text === "location";
        if (!isTheOneRead) addViolation(node, "location may only be read for its protocol and hostname");
      }
    }
    if (ts.isIdentifier(node) && node.text === "location" && isValueIdentifier(node)) {
      const parent = node.parent;
      const isPartRead = ts.isPropertyAccessExpression(parent) &&
        parent.expression === node &&
        (parent.name.text === "protocol" || parent.name.text === "hostname");
      if (!isPartRead) addViolation(node, "location may only be read for its protocol and hostname");
    }
    // A dynamic import loads code.
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      addViolation(node, "prohibited dynamic import");
    }
    // A member key built at run time from text: concatenation, a template or a call.
    if (ts.isElementAccessExpression(node)) {
      const key = node.argumentExpression;
      const isBuiltText = (expression: ts.Expression): boolean =>
        ts.isTemplateExpression(expression) ||
        ts.isCallExpression(expression) ||
        (ts.isParenthesizedExpression(expression) && isBuiltText(expression.expression)) ||
        (
          ts.isBinaryExpression(expression) &&
          expression.operatorToken.kind === ts.SyntaxKind.PlusToken &&
          [expression.left, expression.right].some((side) => ts.isStringLiteralLike(side) || isBuiltText(side))
        );
      if (isBuiltText(key)) addViolation(node, "a member may not be read by a key built at run time");
    }
    // The writer's dispatch sites, exactly; each event a const built in the same block by a
    // captured event constructor, and used only there (the activation's may also be cancelled).
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "nativeApply" &&
      node.arguments[0] !== undefined &&
      ts.isIdentifier(node.arguments[0]) &&
      node.arguments[0].text === "nativeDispatchEvent"
    ) {
      const target = node.arguments[1];
      const list = node.arguments[2];
      const carried = list && ts.isArrayLiteralExpression(list) && list.elements.length === 1 ? list.elements[0] : undefined;
      dispatchSites.push([target ? target.getText(source) : "", carried ? carried.getText(source) : ""]);
      let built = false;
      if (carried && ts.isIdentifier(carried)) {
        let statement: ts.Node = node;
        while (statement.parent && !ts.isBlock(statement.parent)) statement = statement.parent;
        const block = statement.parent;
        if (block && ts.isBlock(block)) {
          for (const sibling of block.statements) {
            if (sibling === statement) break;
            if (!ts.isVariableStatement(sibling) || !(sibling.declarationList.flags & ts.NodeFlags.Const)) continue;
            for (const declaration of sibling.declarationList.declarations) {
              if (!ts.isIdentifier(declaration.name) || declaration.name.text !== carried.text || !declaration.initializer) continue;
              const initializer = declaration.initializer;
              const branches = ts.isConditionalExpression(initializer) ? [initializer.whenTrue, initializer.whenFalse] : [initializer];
              built = branches.every((branch) =>
                ts.isNewExpression(branch) &&
                ts.isIdentifier(branch.expression) &&
                capturedEventConstructors.has(branch.expression.text));
            }
          }
        }
      }
      if (!built) addViolation(node, "the dispatched event carried must be a const built by a captured event constructor in the same block");
    }
    if (ts.isIdentifier(node) && eventNames.has(node.text) && isValueIdentifier(node)) {
      const parent = node.parent;
      const isDispatched = ts.isArrayLiteralExpression(parent) &&
        ts.isCallExpression(parent.parent) &&
        ts.isIdentifier(parent.parent.expression) &&
        parent.parent.expression.text === "nativeApply" &&
        parent.parent.arguments[0] !== undefined &&
        ts.isIdentifier(parent.parent.arguments[0]) &&
        parent.parent.arguments[0].text === "nativeDispatchEvent" &&
        parent.parent.arguments[2] === parent;
      const cancellable = node.text === "activationEvent" || node.text === "selectClick";
      const isCancelled = cancellable &&
        ts.isCallExpression(parent) &&
        ts.isIdentifier(parent.expression) &&
        parent.expression.text === "nativeApply" &&
        parent.arguments[0] !== undefined &&
        ts.isIdentifier(parent.arguments[0]) &&
        parent.arguments[0].text === "nativePreventDefault" &&
        parent.arguments[1] === node;
      if (!isDispatched && !isCancelled) {
        addViolation(node, cancellable
          ? `${node.text} may only be cancelled and dispatched`
          : `${node.text} may only be dispatched`);
      }
    }
    if (ts.isIdentifier(node) && isValueIdentifier(node)) {
      const parent = node.parent;
      const isAvailabilityCheck = ts.isTypeOfExpression(parent);
      const isNativeApplyArgument = (index: number): boolean =>
        ts.isCallExpression(parent) &&
        ts.isIdentifier(parent.expression) &&
        parent.expression.text === "nativeApply" &&
        parent.arguments[index] === node;
      // The captured event intrinsics are never aliased, subclassed or passed along.
      if (capturedEventConstructors.has(node.text) && !isAvailabilityCheck && !(ts.isNewExpression(parent) && parent.expression === node)) {
        addViolation(node, `${node.text} may only be constructed by name`);
      }
      if (capturedEventActions.has(node.text) && !isAvailabilityCheck && !isNativeApplyArgument(0)) {
        addViolation(node, `${node.text} may only be applied through nativeApply`);
      }
      // The page's global object is read member by member, never held or passed along; the one
      // exception defines the capability on it.
      if (pageGlobals.has(node.text) && !isLocalName(node) && !isAvailabilityCheck) {
        const isMemberReceiver = ts.isPropertyAccessExpression(parent) && parent.expression === node;
        const isCapabilityDefinition = ts.isCallExpression(parent) &&
          ts.isIdentifier(parent.expression) &&
          parent.expression.text === "nativeDefineProperty" &&
          parent.arguments[0] === node;
        if (!isMemberReceiver && !isCapabilityDefinition) addViolation(node, `${node.text} may only be read member by member`);
      }
      if (node.text === "protectedWindow") {
        const isMemberReceiver = ts.isPropertyAccessExpression(parent) && parent.expression === node;
        const isEventView = ts.isPropertyAssignment(parent) && parent.initializer === node && staticName(parent.name) === "view";
        // As a receiver, only for the reviewed window listeners.
        const isListenerReceiver = isNativeApplyArgument(1) &&
          ts.isCallExpression(parent) &&
          ts.isIdentifier(parent.arguments[0]) &&
          (parent.arguments[0].text === "nativeAddEventListener" || parent.arguments[0].text === "nativeRemoveEventListener");
        if (!isMemberReceiver && !isListenerReceiver && !isEventView) {
          addViolation(node, "protectedWindow may not be aliased or passed along");
        }
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (!reviewedConstructors.has(name)) addViolation(node, `a constructor outside the reviewed list: ${name}`);
      if (name === "NativeEvent") {
        const first = node.arguments?.[0];
        if (!enclosingWriter(node) || !first || !ts.isStringLiteralLike(first) || (first.text !== "input" && first.text !== "change")) {
          addViolation(node, "NativeEvent may only build the writer's input and change events");
        }
      }
    }
    // A constructor (a capitalized global) is never read by a computed key: `X["proto" + "type"]`.
    if (ts.isElementAccessExpression(node) && !ts.isStringLiteralLike(node.argumentExpression)) {
      const receiver = node.expression;
      const receiverName = ts.isIdentifier(receiver)
        ? receiver.text
        : ts.isPropertyAccessExpression(receiver)
          ? receiver.name.text
          : null;
      if (receiverName !== null && /^[A-Z]/u.test(receiverName)) addViolation(node, "a constructor may not be read by a computed key");
    }
    // No navigation, load or markup by assignment.
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      const written = ts.isIdentifier(node.left) ? (node.left.text === "location" ? "location" : null) : memberName(node.left);
      if (written !== null && navigationMembers.has(written)) addViolation(node, `prohibited navigation or markup write ${written}`);
      if (written !== null && isDomWriteMember(written)) addViolation(node, `prohibited DOM write ${written}`);
    }
    // A timer runs only a function written in place, never text.
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      const first = node.arguments[0];
      if ((name === "setTimeout" || name === "setInterval") && !(first && (ts.isArrowFunction(first) || ts.isFunctionExpression(first)))) {
        addViolation(node, "a timer runs only a function written in place");
      }
    }
    // A prototype is read one named member at a time (`X.prototype.member`), or handed to the
    // descriptor reader with a literal name. Never held in a variable, passed along, wrapped or
    // indexed by a computed key.
    if (isPrototypeRead(node)) {
      const parent = node.parent;
      const namedMemberRead = (ts.isPropertyAccessExpression(parent) && parent.expression === node) ||
        (ts.isElementAccessExpression(parent) && parent.expression === node && ts.isStringLiteralLike(parent.argumentExpression));
      const descriptorRead = ts.isCallExpression(parent) &&
        ts.isIdentifier(parent.expression) &&
        parent.expression.text === "nativeGetOwnPropertyDescriptor" &&
        parent.arguments[0] === node;
      if (!namedMemberRead && !descriptorRead) addViolation(node, "a prototype may only be read one named member at a time");
    }
    // Descriptors are read by a literal name that is no page action, event factory or UI event.
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (name === "nativeGetOwnPropertyDescriptor" || name === "getOwnPropertyDescriptor") {
        const property = node.arguments[1];
        if (
          !property ||
          !ts.isStringLiteralLike(property) ||
          pageActionMembers.has(property.text) ||
          navigationMembers.has(property.text) ||
          isEventFactory(property.text) ||
          uiEventGlobals.has(property.text) ||
          reflectionMembers.has(property.text)
        ) addViolation(node, "a property descriptor may only be read by a literal name that is no page action");
      }
    }
    if (member === "getOwnPropertyDescriptor") {
      const isCallee = ts.isCallExpression(node.parent) && node.parent.expression === node;
      const isCapture = ts.isVariableDeclaration(node.parent) &&
        node.parent.initializer === node &&
        ts.isIdentifier(node.parent.name) &&
        node.parent.name.text === "nativeGetOwnPropertyDescriptor";
      if (!isCallee && !isCapture) {
        addViolation(node, "getOwnPropertyDescriptor may only be captured once, as nativeGetOwnPropertyDescriptor");
      }
    }
    if (ts.isIdentifier(node) && node.text === "nativeGetOwnPropertyDescriptor") {
      const parent = node.parent;
      const isDeclaration = ts.isVariableDeclaration(parent) && parent.name === node;
      const isCallee = ts.isCallExpression(parent) && parent.expression === node;
      if (!isDeclaration && !isCallee && !ts.isTypeOfExpression(parent)) {
        addViolation(node, "nativeGetOwnPropertyDescriptor may only be called directly");
      }
    }
    // Reflect is only `nativeApply = Reflect.apply`.
    if (ts.isIdentifier(node) && node.text === "Reflect") {
      const parent = node.parent;
      const isApplyCapture = ts.isPropertyAccessExpression(parent) &&
        parent.expression === node &&
        parent.name.text === "apply" &&
        ts.isVariableDeclaration(parent.parent) &&
        ts.isIdentifier(parent.parent.name) &&
        parent.parent.name.text === "nativeApply";
      if (!isApplyCapture) addViolation(node, "Reflect may only be captured as nativeApply");
    }
    // A global is never read by a key computed at run time.
    if (
      ts.isElementAccessExpression(node) &&
      isGlobalReceiver(node.expression) &&
      !ts.isStringLiteralLike(node.argumentExpression)
    ) addViolation(node, "a global may not be read by a computed key");
    // Code built from text.
    if (ts.isIdentifier(node) && (node.text === "eval" || node.text === "Function") && !ts.isTypeReferenceNode(node.parent)) {
      const parent = node.parent;
      const isMemberName = (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node);
      if (!isMemberName) addViolation(node, `prohibited dynamic code ${node.text}`);
    }
    // Security review (finding 5): no aliasing around the pins. A page action reached through a
    // prototype (`HTMLElement.prototype.click`) is banned everywhere; the one captured dispatch
    // is the only exception. So are Reflect.construct, a `new` whose callee is not a plain name,
    // and any UI event global outside the two captures.
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const prototypeMember = ts.isPropertyAccessExpression(node) ? node.name.text : staticName(node.argumentExpression);
      const receiver = node.expression;
      const viaPrototype = (ts.isPropertyAccessExpression(receiver) && receiver.name.text === "prototype") ||
        (ts.isElementAccessExpression(receiver) && staticName(receiver.argumentExpression) === "prototype");
      if (prototypeMember !== null && viaPrototype && pageActionMembers.has(prototypeMember)) {
        const declaration = node.parent;
        const isCapturedDispatch = prototypeMember === "dispatchEvent" &&
          receiver.getText(source) === "EventTarget.prototype" &&
          ts.isVariableDeclaration(declaration) &&
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === "nativeDispatchEvent";
        if (!isCapturedDispatch) addViolation(node, `prohibited prototype page action ${prototypeMember}`);
      }
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "construct" &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Reflect"
    ) addViolation(node, "prohibited Reflect.construct");
    if (ts.isNewExpression(node) && !ts.isIdentifier(node.expression)) {
      addViolation(node, "a constructor must be called by its plain name");
    }
    if (ts.isIdentifier(node) && uiEventGlobals.has(node.text)) {
      const declaration = node.parent;
      const isCapture = ts.isVariableDeclaration(declaration) &&
        declaration.initializer === node &&
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === `Native${node.text}` &&
        (node.text === "MouseEvent" || node.text === "PointerEvent" || node.text === "KeyboardEvent");
      const isTypeOnly = ts.isTypeReferenceNode(declaration) || ts.isQualifiedName(declaration);
      const isMember = (ts.isPropertyAccessExpression(declaration) && declaration.name === node) ||
        (ts.isPropertyAssignment(declaration) && declaration.name === node);
      if (!isCapture && !isTypeOnly && !isMember) addViolation(node, `prohibited UI event ${node.text}`);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && /Event$/u.test(node.expression.text)) {
      const name = node.expression.text;
      if (!allowedEventConstructors.has(name)) addViolation(node, `prohibited event constructor ${name}`);
      const first = node.arguments?.[0];
      const declared = ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : null;
      if (name === "NativeMouseEvent" || name === "NativePointerEvent") {
        if (name === "NativeMouseEvent") mouseConstructors += 1;
        else pointerConstructors += 1;
        const typeaheadActivation = first !== undefined && ts.isIdentifier(first) && first.text === "activationType";
        // The dropdown's pick: one "click", held only as `selectClick`.
        const selectPick = name === "NativeMouseEvent" &&
          first !== undefined &&
          ts.isStringLiteralLike(first) &&
          first.text === "click" &&
          declared === "selectClick";
        if (!enclosingWriter(node) || !(typeaheadActivation || selectPick)) {
          addViolation(node, `${name} may only build the typeahead's activation event or the dropdown's one click`);
        }
      }
      if (name === "NativeKeyboardEvent") {
        keyboardConstructors += 1;
        const init = node.arguments?.[1];
        const property = (key: string): ts.Expression | undefined => init && ts.isObjectLiteralExpression(init)
          ? init.properties.find((candidate): candidate is ts.PropertyAssignment =>
            ts.isPropertyAssignment(candidate) && staticName(candidate.name) === key)?.initializer
          : undefined;
        const keyName = property("key");
        const codeName = property("code");
        const loop = enclosingFor(node);
        const binding = loop && ts.isVariableDeclarationList(loop.initializer) ? loop.initializer.declarations[0]?.name : undefined;
        if (
          !enclosingWriter(node) ||
          !first || !ts.isIdentifier(first) || first.text !== "keyType" ||
          declared !== "keyEvent" ||
          !keyName || !ts.isIdentifier(keyName) || keyName.text !== "keyName" ||
          !codeName || !ts.isIdentifier(codeName) || codeName.text !== "keyName" ||
          !loop || !ts.isIdentifier(loop.expression) || loop.expression.text !== "selectKeys" ||
          !isOwnKeyLoop(node) ||
          !binding || binding.getText(source) !== "[keyType, keyName]" ||
          // Exactly these properties: no keyCode, which, charCode or anything spread in.
          node.arguments?.length !== 2 ||
          JSON.stringify(exactProperties(init)) !== JSON.stringify(KEY_EVENT_INIT)
        ) addViolation(node, "NativeKeyboardEvent may only build the dropdown's key events, from selectKeys");
      }
      if (name === "NativeMouseEvent" && declared === "selectClick") {
        if (node.arguments?.length !== 2 || JSON.stringify(exactProperties(node.arguments[1])) !== JSON.stringify(SELECT_CLICK_INIT)) {
          addViolation(node, "the dropdown's click must be built with exactly its reviewed properties");
        }
      }
    }
    // The pinned names are single consts, never parameters, destructured bindings or assignment
    // targets (review finding 5).
    if (ts.isIdentifier(node) && pinnedSelectNames.has(node.text)) {
      const parent = node.parent;
      if (ts.isVariableDeclaration(parent) && parent.name === node) {
        const list = parent.parent;
        if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const)) {
          addViolation(node, `${node.text} must be a const`);
        }
        if (node.text === "sendSelectKeys") sendSelectKeysDeclarations += 1;
      }
      if (ts.isParameter(parent) && parent.name === node) addViolation(node, `${node.text} may not be a parameter`);
      if (ts.isBindingElement(parent) && parent.name === node) {
        // The key loop's own `[keyType, keyName]` binding is the one exception.
        const pattern = parent.parent;
        const loopList = pattern.parent && ts.isVariableDeclaration(pattern.parent) ? pattern.parent.parent : undefined;
        const loop = loopList && ts.isVariableDeclarationList(loopList) ? loopList.parent : undefined;
        const isKeyLoop = (node.text === "keyType" || node.text === "keyName") &&
          ts.isArrayBindingPattern(pattern) &&
          loop !== undefined && ts.isForOfStatement(loop) &&
          ts.isIdentifier(loop.expression) && loop.expression.text === "selectKeys" &&
          loopList !== undefined && ts.isVariableDeclarationList(loopList) && Boolean(loopList.flags & ts.NodeFlags.Const);
        if (!isKeyLoop) addViolation(node, `${node.text} may not be a destructured binding`);
      }
      if (
        ts.isBinaryExpression(parent) &&
        parent.left === node &&
        parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ) addViolation(node, `${node.text} may not be assigned`);
      // sendSelectKeys is only ever called, with a literal: true (close) only where its list is
      // open, false (open) only where its list is closed.
      if (node.text === "sendSelectKeys" && !(ts.isVariableDeclaration(parent) && parent.name === node)) {
        const call = ts.isCallExpression(parent) && parent.expression === node ? parent : null;
        const closing = call?.arguments.length === 1 ? call.arguments[0].kind : undefined;
        const guards = call ? guardingIfs(call).map((guard) => conjuncts(guard.expression)) : [];
        const guarded = closing === ts.SyntaxKind.TrueKeyword
          ? guards.some((guard) => guard.includes("selectOpen()"))
          : closing === ts.SyntaxKind.FalseKeyword
            ? guards.some((guard) => guard.length === 1 && guard[0] === "!selectOpen()")
            : false;
        if (!call || !enclosingWriter(node) || !guarded) {
          addViolation(node, "sendSelectKeys may only be called with true where the list is open, or false where it is closed");
        }
        // Re-check R5: the call is a statement of its own directly under that guard: the `if`'s
        // then-statement, or a statement of the block that is. No loop or other statement between.
        const statement = call?.parent;
        const holder = statement && ts.isExpressionStatement(statement) ? statement.parent : undefined;
        const directIf = holder && ts.isIfStatement(holder) && holder.thenStatement === statement
          ? holder
          : holder && ts.isBlock(holder) && ts.isIfStatement(holder.parent) && holder.parent.thenStatement === holder
            ? holder.parent
            : null;
        const directGuard = directIf ? conjuncts(directIf.expression) : [];
        const directlyGuarded = closing === ts.SyntaxKind.TrueKeyword
          ? directGuard.includes("selectOpen()")
          : closing === ts.SyntaxKind.FalseKeyword && directGuard.length === 1 && directGuard[0] === "!selectOpen()";
        if (!directlyGuarded) addViolation(node, "sendSelectKeys must sit directly under its guard, with no loop between");
        if (call && insideLoopOrCallback(call)) addViolation(node, "sendSelectKeys may not be called inside a loop or a callback");
        // Escape goes out once per dropdown: its guard is exactly "not sent yet, and the list is
        // open", and the flag is set right before it.
        if (closing === ts.SyntaxKind.TrueKeyword) {
          const then = directIf?.thenStatement;
          const statements = then && ts.isBlock(then) ? then.statements.map((statement) => statement.getText(source)) : [];
          if (
            JSON.stringify([...directGuard].sort()) !== JSON.stringify(["!pending.closeKeysSent", "selectOpen()"]) ||
            JSON.stringify(statements) !== JSON.stringify(["pending.closeKeysSent = true;", "sendSelectKeys(true);"])
          ) addViolation(node, "Escape may be sent only once, where the list is open");
        }
        // ArrowDown opens the list once, where Fill first starts on the dropdown.
        if (closing === ts.SyntaxKind.FalseKeyword) {
          selectOpenSends += 1;
          let firstOpen = false;
          let child: ts.Node = node;
          for (let current: ts.Node | undefined = node.parent; current; child = current, current = current.parent) {
            if (ts.isFunctionLike(current)) break;
            if (ts.isIfStatement(current) && current.thenStatement === child && current.expression.getText(source) === "pending === null") {
              firstOpen = true;
            }
          }
          if (!firstOpen) addViolation(node, "ArrowDown may be sent only where Fill first opens the list");
        }
      }
    }
    // The pinned writer bindings (re-check R5).
    if (ts.isIdentifier(node) && Object.hasOwn(PINNED_WRITER_BINDINGS, node.text) && enclosingWriter(node)) {
      const pin = PINNED_WRITER_BINDINGS[node.text];
      const parent = node.parent;
      const binds =
        ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent) ||
          ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isFunctionExpression(parent) ||
          ts.isClassExpression(parent)) && parent.name === node);
      if (binds) {
        pinnedWriterBindingTotals.set(node.text, (pinnedWriterBindingTotals.get(node.text) ?? 0) + 1);
        const list = ts.isVariableDeclaration(parent) ? parent.parent : undefined;
        const initializer = ts.isVariableDeclaration(parent) ? parent.initializer?.getText(source).replace(/\s+/gu, " ") : undefined;
        const loopVariable = list !== undefined && (ts.isForOfStatement(list.parent) || ts.isForInStatement(list.parent) || ts.isForStatement(list.parent));
        const declaredKind = list !== undefined && ts.isVariableDeclarationList(list)
          ? (list.flags & ts.NodeFlags.Const ? "const" : list.flags & ts.NodeFlags.Let ? "let" : "var")
          : null;
        if (
          !ts.isVariableDeclaration(parent) ||
          !list || !ts.isVariableDeclarationList(list) ||
          !(declaredKind === "const" || (declaredKind === "let" && pin.allowLet === true)) ||
          loopVariable ||
          initializer === undefined || !pin.initializers.includes(initializer)
        ) {
          addViolation(node, pin.detail);
        } else {
          const seen = pinnedWriterBindingCounts.get(node.text) ?? new Set<string>();
          if (seen.has(initializer)) addViolation(node, pin.detail);
          seen.add(initializer);
          pinnedWriterBindingCounts.set(node.text, seen);
        }
      }
      // A `let` pin (the pending state) is only ever set to a fresh state object, exactly one of
      // the reviewed creations.
      if (
        ts.isBinaryExpression(parent) &&
        parent.left === node &&
        parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
        !(
          pin.allowLet === true &&
          parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isObjectLiteralExpression(parent.right) &&
          PENDING_CREATIONS.includes(JSON.stringify(
            parent.right.properties.map((property) => property.getText(source).replace(/\s+/gu, " ")).sort()
          ))
        )
      ) addViolation(node, pin.detail);
    }
    // A pending state changes only at its reviewed places (N1), and the caller's request never
    // changes (N2).
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && enclosingWriter(node)) {
      const root = rootIdentifier(node.left);
      if (root === "request" || root === "value") addViolation(node, "the caller's request may not be changed");
      if (root === "pending" && !ts.isIdentifier(node.left)) {
        const write = ts.isPropertyAccessExpression(node.left) && ts.isIdentifier(node.left.expression)
          ? `${node.left.name.text}=${node.right.getText(source)}`.replace(/\s+/gu, "")
          : "<other>";
        let allowed = node.operatorToken.kind === ts.SyntaxKind.EqualsToken && PENDING_WRITES.has(write);
        if (allowed && write === "closeKeysSent=true") {
          // Only right before Escape, under its guard.
          const statement = node.parent;
          const block = statement?.parent;
          const guard = block?.parent;
          allowed = statement !== undefined && ts.isExpressionStatement(statement) &&
            block !== undefined && ts.isBlock(block) && block.statements[0] === statement &&
            guard !== undefined && ts.isIfStatement(guard) && guard.thenStatement === block &&
            JSON.stringify([...conjuncts(guard.expression)].sort()) === JSON.stringify(["!pending.closeKeysSent", "selectOpen()"]);
        }
        if (!allowed) addViolation(node, "pending's state may only change at its reviewed places");
      }
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && enclosingWriter(node) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      const root = rootIdentifier(node.operand);
      if (root === "pending") addViolation(node, "pending's state may only change at its reviewed places");
      if (root === "request" || root === "value") addViolation(node, "the caller's request may not be changed");
    }
    if (ts.isDeleteExpression(node) && enclosingWriter(node)) {
      const root = rootIdentifier(node.expression);
      if (root === "pending") addViolation(node, "pending's state may only change at its reviewed places");
      if (root === "request" || root === "value") addViolation(node, "the caller's request may not be changed");
    }
    // The matches use the saved answer's own parts (N4).
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && enclosingWriter(node)) {
      const args = node.arguments.map((argument) => argument.getText(source)).join(", ");
      if (node.expression.text === "matchSelectOption" && args !== "context, listed, pending.savedParts") {
        addViolation(node, "the dropdown's match must use the saved answer's parts");
      }
      if (node.expression.text === "matchTypeaheadOption" && args !== "context, options, pending.savedParts") {
        addViolation(node, "the typeahead's match must use the saved place's parts");
      }
    }
    // sendSelectKeys and leaveSelect are only called, never passed around; leaveSelect only straight
    // from the writer, sendSelectKeys from the writer or leaveSelect (N6).
    if (ts.isIdentifier(node) && (node.text === "leaveSelect" || node.text === "sendSelectKeys") && enclosingWriter(node)) {
      const parent = node.parent;
      const declared = ts.isVariableDeclaration(parent) && parent.name === node;
      const called = ts.isCallExpression(parent) && parent.expression === node;
      if (!declared && !called) addViolation(node, `${node.text} may only be called`);
      if (called) {
        const owner = nearestFunction(parent);
        const direct = node.text === "leaveSelect"
          ? isWriterMethod(owner)
          : isWriterMethod(owner) || isDeclaredArrow(owner, "leaveSelect");
        if (!direct) addViolation(node, `${node.text} may only be called directly in the writer${node.text === "sendSelectKeys" ? " or leaveSelect" : ""}`);
      }
    }
    // Leaving the field (which may send Escape) happens at its four reviewed places only, never in
    // a loop or a callback (focused review, finding 4).
    if (ts.isIdentifier(node) && node.text === "leaveSelect" && ts.isCallExpression(node.parent) && node.parent.expression === node) {
      leaveSelectCalls += 1;
      if (!enclosingWriter(node) || insideLoopOrCallback(node.parent)) {
        addViolation(node, "leaveSelect may not be called inside a loop or a callback");
      }
    }
    // The typeahead's one value write, shared by the dropdown, types only into its own input.
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "typeaheadSetValue"
    ) {
      const [writtenTo, written] = node.arguments;
      if (
        !writtenTo ||
        !["pending.input", "typeaheadInput", "selectInput"].includes(writtenTo.getText(source)) ||
        !written ||
        !(written.getText(source) === '""' || (ts.isIdentifier(written) && written.text === "typed"))
      ) addViolation(node, "typeaheadSetValue may only write the saved text, or nothing, into its own input");
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      (node.name.text === "NativeMouseEvent" || node.name.text === "NativePointerEvent" || node.name.text === "NativeKeyboardEvent")
    ) {
      const expected = node.name.text.slice("Native".length);
      if (!node.initializer || !ts.isIdentifier(node.initializer) || node.initializer.text !== expected) {
        addViolation(node, `${node.name.text} must capture the native ${expected}`);
      }
    }
    // The dropdown's keys: only the two literal lists, and only ever one of them.
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && (node.name.text === "selectOpenKeys" || node.name.text === "selectCloseKeys")) {
      selectKeyLists += 1;
      const expected = node.name.text === "selectOpenKeys" ? SELECT_OPEN_KEYS : SELECT_CLOSE_KEYS;
      if (!enclosingWriter(node) || literalPairs(node.initializer) !== JSON.stringify(expected)) {
        addViolation(node, "the dropdown's keys must be exactly keydown/keyup ArrowDown to open and keydown/keyup Escape to close");
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "selectKeys") {
      selectKeyChoices += 1;
      if (!enclosingWriter(node) || node.initializer?.getText(source) !== "closing ? selectCloseKeys : selectOpenKeys") {
        addViolation(node, "selectKeys may only be selectCloseKeys or selectOpenKeys");
      }
    }
    if (ts.isStringLiteralLike(node) && node.text === "Enter") addViolation(node, "the world never names the Enter key");
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "selectInput") {
      selectInputDeclarations += 1;
      if (!enclosingWriter(node) || node.initializer?.getText(source) !== "target.control") {
        addViolation(node, "selectInput may only be the sealed target's own control");
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "selectOption") {
      selectOptionDeclarations += 1;
      if (!enclosingWriter(node) || node.initializer?.getText(source) !== "selectMatch.option") {
        addViolation(node, "selectOption may only be the option matchSelectOption chose");
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "selectMatch" && enclosingWriter(node)) {
      const initializer = node.initializer;
      const chosen = initializer && ts.isConditionalExpression(initializer) ? initializer.whenFalse : initializer;
      if (
        !chosen ||
        !ts.isCallExpression(chosen) ||
        !ts.isIdentifier(chosen.expression) ||
        chosen.expression.text !== "matchSelectOption"
      ) addViolation(node, "the dropdown's match must come from matchSelectOption");
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "typeaheadActivationTypes") {
      activationTypeLists += 1;
      const initializer = node.initializer && ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer;
      const values = initializer && ts.isArrayLiteralExpression(initializer)
        ? initializer.elements.map((element) => ts.isStringLiteralLike(element) ? element.text : "<dynamic>")
        : [];
      if (JSON.stringify(values) !== JSON.stringify(TYPEAHEAD_ACTIVATION_TYPES) || !enclosingWriter(node)) {
        addViolation(node, "the typeahead activation must send exactly pointerdown, mousedown, mouseup, click");
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "typeaheadOption") {
      optionDeclarations += 1;
      const initializer = node.initializer;
      if (
        !enclosingWriter(node) ||
        !initializer ||
        !ts.isPropertyAccessExpression(initializer) ||
        initializer.name.text !== "option" ||
        !ts.isIdentifier(initializer.expression) ||
        initializer.expression.text !== "match"
      ) addViolation(node, "typeaheadOption may only be the option matchTypeaheadOption chose");
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "match" && enclosingWriter(node)) {
      const initializer = node.initializer;
      const chosen = initializer && ts.isConditionalExpression(initializer) ? initializer.whenFalse : initializer;
      if (
        !chosen ||
        !ts.isCallExpression(chosen) ||
        !ts.isIdentifier(chosen.expression) ||
        chosen.expression.text !== "matchTypeaheadOption"
      ) addViolation(node, "the typeahead's match must come from matchTypeaheadOption");
    }
    if (ts.isIdentifier(node) && node.text === "nativeDispatchEvent") {
      const isDeclaration = ts.isVariableDeclaration(node.parent) && node.parent.name === node;
      const isAvailabilityCheck = ts.isTypeOfExpression(node.parent);
      if (!isDeclaration && !isAvailabilityCheck && !enclosingWriter(node)) {
        addViolation(node, "nativeDispatchEvent may be used only inside the atomic writer");
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "nativeApply" &&
      node.arguments[0] &&
      ts.isIdentifier(node.arguments[0]) &&
      node.arguments[0].text === "nativeDispatchEvent"
    ) {
      const target = node.arguments[1];
      const eventList = node.arguments[2];
      const eventName = eventList && ts.isArrayLiteralExpression(eventList) && eventList.elements[0] && ts.isIdentifier(eventList.elements[0])
        ? eventList.elements[0].text
        : null;
      if (eventName === "keyEvent" || (target && ts.isIdentifier(target) && target.text === "selectInput")) {
        keySites += 1;
        const loop = enclosingFor(node);
        if (
          !target || !ts.isIdentifier(target) || target.text !== "selectInput" ||
          eventName !== "keyEvent" ||
          !loop || !ts.isIdentifier(loop.expression) || loop.expression.text !== "selectKeys"
        ) addViolation(node, "the dropdown's keys must be dispatched only to its own input, from selectKeys");
        if (!isOwnKeyLoop(node)) addViolation(node, "the dropdown's key loop must be sendSelectKeys' own, with no other loop");
      }
      if (eventName === "selectClick" || (target && ts.isIdentifier(target) && target.text === "selectOption")) {
        selectClickSites += 1;
        // Its guard is exactly the four re-checks joined by &&: nothing more, nothing less, and no
        // other operator (review finding 5).
        const guard = enclosingIf(node);
        const guardChecks = guard && guard.thenStatement.getStart(source) <= node.getStart(source) && node.getEnd() <= guard.thenStatement.getEnd()
          ? conjuncts(guard.expression)
          : [];
        let statement: ts.Node = node;
        while (statement.parent && !ts.isBlock(statement.parent)) statement = statement.parent;
        const siblings = statement.parent && ts.isBlock(statement.parent) ? statement.parent.statements : undefined;
        const previous = siblings ? siblings[siblings.indexOf(statement as ts.Statement) - 1] : undefined;
        if (
          !target || !ts.isIdentifier(target) || target.text !== "selectOption" ||
          eventName !== "selectClick" ||
          JSON.stringify([...guardChecks].sort()) !== JSON.stringify([...SELECT_CLICK_GUARD].sort()) ||
          // Fill's click is cancelled before it is sent: no activation behaviour runs anywhere.
          previous?.getText(source) !== "nativeApply(nativePreventDefault, selectClick, []);"
        ) addViolation(node, "the dropdown's click must be cancelled and dispatched only to the re-checked chosen option");
      }
      if (eventName === "activationEvent" || (target && ts.isIdentifier(target) && target.text === "typeaheadOption")) {
        activationSites += 1;
        const loop = enclosingFor(node);
        const loopText = loop?.getText(source) ?? "";
        if (
          !target ||
          !ts.isIdentifier(target) ||
          target.text !== "typeaheadOption" ||
          eventName !== "activationEvent" ||
          !loop ||
          !ts.isIdentifier(loop.expression) ||
          loop.expression.text !== "typeaheadActivationTypes" ||
          !loopText.includes("typeaheadListbox(context, typeaheadInput) !== listbox") ||
          !loopText.includes("!listbox.contains(typeaheadOption)") ||
          !loopText.includes("!isSafeTypeaheadActivation(context, typeaheadOption, listbox)") ||
          // Fill's click is cancelled before it is sent: no activation behaviour runs anywhere.
          !loopText.includes('if (activationType === "click") nativeApply(nativePreventDefault, activationEvent, []);')
        ) addViolation(node, "the typeahead activation must dispatch only to the re-checked chosen option");
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isElementAccessExpression(callee)
          ? staticName(callee.argumentExpression)
          : null;
      if (name !== null && [
        "click", "dblclick", "focus", "blur", "submit", "requestSubmit", "showPicker", "showModal",
        "reload", "navigate", "pushState", "replaceState", "scrollIntoView", "assign", "open", "select",
        "setSelectionRange", "setRangeText", "execCommand"
      ].includes(name)) {
        addViolation(node, `prohibited page action ${name}`);
      }
      if (ts.isPropertyAccessExpression(callee) && /\blocation\b/u.test(callee.expression.getText(source))) {
        addViolation(node, "prohibited location call");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (activationSites !== 1) violations.add(`${WORLD_PATH}: exactly one typeahead activation dispatch site (found ${activationSites})`);
  if (JSON.stringify(dispatchSites) !== JSON.stringify(expectedDispatchSites)) {
    violations.add(`${WORLD_PATH}: the writer's dispatch sites must stay exactly ${JSON.stringify(expectedDispatchSites)} (found ${JSON.stringify(dispatchSites)})`);
  }
  if (pointerConstructors !== 1 || mouseConstructors !== 2) {
    violations.add(`${WORLD_PATH}: exactly one pointer and two mouse event constructors, for the typeahead's activation and the dropdown's click`);
  }
  if (activationTypeLists !== 1) violations.add(`${WORLD_PATH}: exactly one typeahead activation type list`);
  if (optionDeclarations !== 1) violations.add(`${WORLD_PATH}: exactly one typeaheadOption`);
  if (keyboardConstructors !== 1) violations.add(`${WORLD_PATH}: exactly one keyboard event constructor, for the dropdown's keys`);
  if (keySites !== 1) violations.add(`${WORLD_PATH}: exactly one dropdown key dispatch site (found ${keySites})`);
  if (selectKeyLists !== 2 || selectKeyChoices !== 1) violations.add(`${WORLD_PATH}: exactly the two dropdown key lists and one choice between them`);
  if (selectClickSites !== 1) violations.add(`${WORLD_PATH}: exactly one dropdown click dispatch site (found ${selectClickSites})`);
  if (selectOptionDeclarations !== 1) violations.add(`${WORLD_PATH}: exactly one selectOption`);
  if (selectInputDeclarations !== 1) violations.add(`${WORLD_PATH}: exactly one selectInput`);
  if (sendSelectKeysDeclarations !== 1) violations.add(`${WORLD_PATH}: exactly one sendSelectKeys`);
  if (leaveSelectCalls !== 4) violations.add(`${WORLD_PATH}: leaveSelect may be called only at its four reviewed places (found ${leaveSelectCalls})`);
  if (selectOpenSends !== 1) violations.add(`${WORLD_PATH}: ArrowDown may be sent only where Fill first opens the list (found ${selectOpenSends} sends)`);
  for (const [name, pin] of Object.entries(PINNED_WRITER_BINDINGS)) {
    if ((pinnedWriterBindingTotals.get(name) ?? 0) !== pin.count) {
      violations.add(`${WORLD_PATH}: ${pin.detail} (found ${pinnedWriterBindingTotals.get(name) ?? 0} bindings)`);
    }
  }
  return [...violations].sort();
}

function obsoleteWriterViolations(fixtures: readonly SourceFixture[]): string[] {
  const violations: string[] = [];
  for (const fixture of fixtures) {
    if (REMOVED_WRITER_PATHS.includes(fixture.path as (typeof REMOVED_WRITER_PATHS)[number])) {
      violations.push(fixture.path + ": removed writer module exists");
    }
    for (const name of REMOVED_WRITER_AUTHORITY_NAMES) {
      if (fixture.source.includes(name)) violations.push(fixture.path + ": removed writer authority " + name);
    }
  }
  return violations;
}

function assertNoObsoleteWriterSurface(fixtures: readonly SourceFixture[]): void {
  assert.deepEqual(
    obsoleteWriterViolations(fixtures),
    [],
    "Production must not restore or import removed browser-write modules or writer-authority APIs."
  );
}

function assertNoExperimentalLiterals(fixtures: readonly SourceFixture[]): void {
  const violations = fixtures.flatMap((fixture) =>
    PROHIBITED_EXPERIMENTAL_LITERALS
      .filter((literal) => fixture.source.includes(literal))
      .map((literal) => fixture.path + ": prohibited experimental dependency " + literal)
  );
  assert.deepEqual(
    violations,
    [],
    "Protected browser source must not depend on runImmediately or required uniqueContextId."
  );
}

async function sourceFixtures(input: Readonly<{
  excludedDirectories: ReadonlySet<string>;
  excludeHiddenDirectories: boolean;
}>): Promise<SourceFixture[]> {
  const fixtures: SourceFixture[] = [];
  const walk = async (absoluteDirectory: string): Promise<void> => {
    for (const entry of await readdir(absoluteDirectory, { withFileTypes: true })) {
      if (
        entry.isDirectory() && (
          input.excludedDirectories.has(entry.name) ||
          (input.excludeHiddenDirectories && entry.name.startsWith("."))
        )
      ) {
        continue;
      }
      const absolutePath = join(absoluteDirectory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolutePath);
      } else if (entry.isFile() && /\.[cm]?[jt]sx?$/u.test(entry.name)) {
        fixtures.push({
          path: relative(REPOSITORY_ROOT, absolutePath),
          source: await readFile(absolutePath, "utf8")
        });
      }
    }
  };
  await walk(REPOSITORY_ROOT);
  return fixtures;
}

async function productionSourceFixtures(): Promise<SourceFixture[]> {
  return sourceFixtures({
    excludedDirectories: EXCLUDED_SOURCE_DIRECTORIES,
    excludeHiddenDirectories: true
  });
}

async function productionReachabilityFixtures(): Promise<SourceFixture[]> {
  return sourceFixtures({
    excludedDirectories: REACHABILITY_EXCLUDED_SOURCE_DIRECTORIES,
    excludeHiddenDirectories: false
  });
}

test("a one-byte session-source change fails the sealed baseline", async () => {
  const bytes = await readFile(repositoryPath(SESSION_PATH));
  assert.throws(
    () => assertSealedSource(SESSION_PATH, oneByteChanged(bytes)),
    (error: unknown) => error instanceof Error && error.message.includes(BASELINE_MISMATCH_MESSAGE)
  );
});

test("a one-byte world-source change fails the sealed baseline", async () => {
  const bytes = await readFile(repositoryPath(WORLD_PATH));
  assert.throws(
    () => assertSealedSource(WORLD_PATH, oneByteChanged(bytes)),
    (error: unknown) => error instanceof Error && error.message.includes(BASELINE_MISMATCH_MESSAGE)
  );
});

test("the exact current protected production sources match their sealed baselines", async () => {
  for (const path of PROTECTED_SOURCE_PATHS) {
    assertSealedSource(path, await readFile(repositoryPath(path)));
  }
});

test("the protected isolated world confines applicant-current reads to the atomic writer", async () => {
  assert.deepEqual(
    protectedWorldApplicantReadViolations(await readFile(repositoryPath(WORLD_PATH), "utf8")),
    [],
    "Protected inspection must not read current/default control state outside the reviewed writer-local native-accessor paths."
  );
});

test("representative protected applicant-current reads are rejected", () => {
  for (const member of PROHIBITED_PROTECTED_APPLICANT_READ_MEMBERS) {
    const violations = protectedWorldApplicantReadViolations(
      `function syntheticProtectedInspection(surface: object) { void surface.${member}; }`
    );
    assert.ok(
      violations.some((violation) => violation.includes(member)),
      `missing synthetic applicant-current violation for ${member}`
    );
  }

  for (const attribute of PROHIBITED_PROTECTED_APPLICANT_STATE_ATTRIBUTES) {
    const violations = protectedWorldApplicantReadViolations(
      `function syntheticProtectedInspection(input: Element) { void input.getAttribute("${attribute}"); }`
    );
    assert.ok(
      violations.some((violation) => violation.includes(`attribute read ${attribute}`)),
      `missing synthetic applicant-state attribute violation for ${attribute}`
    );
  }

  const alternateForms = protectedWorldApplicantReadViolations(`
    function syntheticProtectedInspection(input: object, option: object) {
      void input["checked"];
      const { files } = input as { files: unknown };
      void Reflect.get(option, "selected");
    }
  `);
  for (const member of ["checked", "files", "selected"]) {
    assert.ok(
      alternateForms.some((violation) => violation.includes(member)),
      `missing alternate-syntax applicant-current violation for ${member}`
    );
  }

  const writerDirectRead = protectedWorldApplicantReadViolations(`
    class SyntheticCapability {
      writeCandidateField(control: HTMLInputElement) {
        void control.value;
      }
    }
  `);
  assert.ok(
    writerDirectRead.some((violation) => violation.includes("member read value")),
    "the writer may not bypass its reviewed native-accessor path"
  );
});

test("protected semantic, filtered text, and proposal payload reads remain permitted", () => {
  assert.deepEqual(protectedWorldApplicantReadViolations(`
    class SyntheticCapability {
      writeCandidateField(request: { proposal: { value: string } }) {
        void (request.proposal as Readonly<{ value: string }>).value;
      }
      inspect(
        input: HTMLInputElement,
        option: HTMLOptionElement,
        node: Node,
        element: HTMLElement
      ) {
        void input.type;
        void input.required;
        void input.getAttribute("autocomplete");
        void option.getAttribute("label");
        void node.nodeValue;
        void element.isContentEditable;
      }
    }
  `), []);
});

test("the protected world preserves the exact synchronous atomic-writer shape", async () => {
  assert.deepEqual(
    protectedWorldAtomicWriterViolations(await readFile(repositoryPath(WORLD_PATH), "utf8")),
    [],
    "The protected writer must remain synchronous, selector-free, one-mutation, and bounded to its exact native event paths."
  );
});

test("the one granted page action: activating the chosen typeahead option, and nothing else", async () => {
  const source = await readFile(repositoryPath(WORLD_PATH), "utf8");
  assert.deepEqual(
    protectedWorldTypeaheadActivationViolations(source),
    [],
    "The world may activate only the re-checked, chosen typeahead option, with its four pinned events."
  );
});

test("representative widened activations, other page actions and other events are rejected", async () => {
  const source = await readFile(repositoryPath(WORLD_PATH), "utf8");
  const variants: Array<[string, string, RegExp]> = [
    [
      "a fifth activation event",
      '["pointerdown", "mousedown", "mouseup", "click"] as const',
      /exactly pointerdown, mousedown, mouseup, click/u
    ],
    [
      "activating another element",
      "nativeApply(nativeDispatchEvent, typeaheadOption, [activationEvent]);",
      /dispatch only to the re-checked chosen option/u
    ],
    [
      "dropping the safety re-check",
      "!isSafeTypeaheadActivation(context, typeaheadOption, listbox)\n                ) break;",
      /dispatch only to the re-checked chosen option/u
    ],
    [
      "an option not chosen by the matcher",
      "const typeaheadOption = match.option;",
      /typeaheadOption may only be the option matchTypeaheadOption chose/u
    ],
    [
      "an uncancelled click",
      'if (activationType === "click") nativeApply(nativePreventDefault, activationEvent, []);',
      /dispatch only to the re-checked chosen option/u
    ],
    // The react-select dropdown (the owner's second grant).
    [
      "a dropdown key list with Enter",
      'const selectOpenKeys = [["keydown", "ArrowDown"], ["keyup", "ArrowDown"]] as const;',
      /the dropdown's keys must be exactly/u
    ],
    [
      "a dropdown key list with another key",
      'const selectCloseKeys = [["keydown", "Escape"], ["keyup", "Escape"]] as const;',
      /the dropdown's keys must be exactly/u
    ],
    [
      "dropdown keys sent to another element",
      "nativeApply(nativeDispatchEvent, selectInput, [keyEvent]);",
      /the dropdown's keys must be dispatched only to its own input/u
    ],
    [
      "dropdown keys from another list",
      "const selectKeys = closing ? selectCloseKeys : selectOpenKeys;",
      /selectKeys may only be selectCloseKeys or selectOpenKeys/u
    ],
    [
      "a dropdown key named at run time",
      "                  key: keyName,",
      /NativeKeyboardEvent may only build the dropdown's key events/u
    ],
    [
      "an uncancelled dropdown click",
      "                nativeApply(nativePreventDefault, selectClick, []);",
      /the dropdown's click must be cancelled and dispatched only to the re-checked chosen option/u
    ],
    [
      "a dropdown click on another element",
      "nativeApply(nativeDispatchEvent, selectOption, [selectClick]);",
      /the dropdown's click must be cancelled and dispatched only to the re-checked chosen option/u
    ],
    [
      "dropping the dropdown's safety re-check",
      "                isSafeTypeaheadActivation(context, selectOption, openList)\n              ) {",
      /the dropdown's click must be cancelled and dispatched only to the re-checked chosen option/u
    ],
    [
      "a dropdown option not chosen by the matcher",
      "const selectOption = selectMatch.option;",
      /selectOption may only be the option matchSelectOption chose/u
    ],
    [
      "a mousedown on the dropdown's option",
      'const selectClick = new NativeMouseEvent("click", {',
      /NativeMouseEvent may only build the typeahead's activation event or the dropdown's one click/u
    ],
    // The security review's bypasses of the first version of these rules (finding 5).
    [
      "a key code added to the dropdown's key",
      "                  code: keyName,",
      /NativeKeyboardEvent may only build the dropdown's key events/u
    ],
    [
      "a dropdown click guard that is always true",
      "                isSafeTypeaheadActivation(context, selectOption, openList)\n              ) {",
      /the dropdown's click must be cancelled and dispatched only to the re-checked chosen option/u
    ],
    [
      "a negated dropdown click guard",
      "                isSafeTypeaheadActivation(context, selectOption, openList)\n              ) {",
      /the dropdown's click must be cancelled and dispatched only to the re-checked chosen option/u
    ],
    [
      "a reassignable dropdown input",
      "const selectInput = target.control;",
      /selectInput must be a const/u
    ],
    [
      "a parameter shadowing the dropdown input",
      "const sendSelectKeys = [(closing: boolean): void => {",
      /selectInput may not be a parameter/u
    ],
    [
      "Escape sent whatever the list's state",
      "              if (!selectOpen()) sendSelectKeys(false);",
      /sendSelectKeys may only be called with true where the list is open/u
    ],
    [
      "typing into another element",
      'if (!typeaheadSetValue(selectInput, typed)) return failed("UNEXPECTED_ACTIVITY");',
      /typeaheadSetValue may only write the saved text, or nothing, into its own input/u
    ],
    // The re-check's bypasses of these rules (R5).
    [
      "re-binding the writer's target",
      "          if (isSelectTarget) {",
      /target may only be bound once in the writer/u
    ],
    [
      "Escape sent in a loop",
      "                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              // Asked after",
      /sendSelectKeys must sit directly under its guard/u
    ],
    [
      "an extra ArrowDown after the pick",
      "                nativeApply(nativeDispatchEvent, selectOption, [selectClick]);\n              }",
      /ArrowDown may be sent only where Fill first opens the list/u
    ],
    [
      "changing what Fill types",
      'const typed = selectParts.mode === "SEARCHABLE" ? savedAnswer.split(",")[0].trim() : "";',
      /typed may only be the saved answer's first part/u
    ],
    [
      "changing the saved answer",
      "const savedAnswer = (request.proposal as Readonly<{ value: string }>).value;",
      /savedAnswer may only be the approved proposal's value/u
    ],
    // The focused review's bypasses of the R5 rules (finding 4).
    [
      "a loop around the Escape guard",
      "              if (!pending.closeKeysSent && selectOpen()) {\n                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              return selectPending();",
      /may not be called inside a loop or a callback/u
    ],
    [
      "a loop around the ArrowDown guard",
      "              if (!selectOpen()) sendSelectKeys(false);",
      /may not be called inside a loop or a callback/u
    ],
    [
      "Escape sent from a callback",
      "                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              return selectPending();",
      /may not be called inside a loop or a callback/u
    ],
    [
      "a loop around the key loop",
      "              for (const [keyType, keyName] of selectKeys) {",
      /the dropdown's key loop must be sendSelectKeys' own, with no other loop/u
    ],
    [
      "a forged request",
      "            const selectInput = target.control;",
      /request may only be the caller's request/u
    ],
    [
      "leaving the field in a loop",
      '              if (nativeNow() >= pending.deadline) return leaveSelect("NO_MATCHING_OPTION");',
      /may not be called inside a loop or a callback/u
    ],
    [
      "Escape on every poll",
      "              if (!pending.closeKeysSent && selectOpen()) {\n                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              return selectPending();",
      /Escape may be sent only once, where the list is open/u
    ],
    [
      "a dropdown read as another kind",
      "            const selectParts = liveSelect;",
      /selectParts may only be the live dropdown's own parts/u
    ],
    [
      "a shadowed pending",
      "              if (!selectOpen()) sendSelectKeys(false);",
      /pending may only be the dropdown's or the typeahead's own pending state/u
    ],
    // The focused review's fix check (N1-N7).
    [
      "the Escape flag reset",
      "              if (!pending.closeKeysSent && selectOpen()) {\n                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              return selectPending();",
      /pending's state may only change at its reviewed places/u
    ],
    [
      "the approved answer changed in place",
      "            const savedAnswer = (request.proposal as Readonly<{ value: string }>).value;",
      /the caller's request may not be changed/u
    ],
    [
      "other parts to match",
      "              const savedParts = placeParts(context, savedAnswer);",
      /savedParts may only be the saved answer's parts/u
    ],
    [
      "a match against other parts",
      "matchSelectOption(context, listed, pending.savedParts)",
      /the dropdown's match must use the saved answer's parts/u
    ],
    [
      "a list always open",
      'const selectOpen = [(): boolean => ariaTokenFor(context, selectInput, "aria-expanded") === "true"][0];',
      /selectOpen may only read the dropdown's own aria-expanded/u
    ],
    [
      "leaving through a wrapper",
      '              if (nativeNow() >= pending.deadline) return leaveSelect("NO_MATCHING_OPTION");',
      /leaveSelect may only be called directly in the writer/u
    ],
    [
      "a pending state rebuilt",
      "              const openList = reactSelectListbox(context, selectInput, selectParts);",
      /pending may only be the dropdown's or the typeahead's own pending state/u
    ]
  ];
  const replacements: Record<string, string> = {
    "a fifth activation event": '["pointerdown", "mousedown", "mouseup", "click", "dblclick"] as const',
    "activating another element": "nativeApply(nativeDispatchEvent, listbox, [activationEvent]);",
    "dropping the safety re-check": "false\n                ) break;",
    "an option not chosen by the matcher": "const typeaheadOption = listbox;",
    "an uncancelled click": "",
    "a dropdown key list with Enter": 'const selectOpenKeys = [["keydown", "ArrowDown"], ["keyup", "ArrowDown"], ["keydown", "En" + "ter"]] as const;',
    "a dropdown key list with another key": 'const selectCloseKeys = [["keydown", "Escape"], ["keyup", "Tab"]] as const;',
    "dropdown keys sent to another element": "nativeApply(nativeDispatchEvent, selectInput.form!, [keyEvent]);",
    "dropdown keys from another list": 'const selectKeys = closing ? selectCloseKeys : [["keydown", " "]] as const;',
    "a dropdown key named at run time": "                  key: closing ? keyName : String.fromCharCode(13),",
    "an uncancelled dropdown click": "",
    "a dropdown click on another element": "nativeApply(nativeDispatchEvent, openList, [selectClick]);",
    "dropping the dropdown's safety re-check": "                true\n              ) {",
    "a dropdown option not chosen by the matcher": "const selectOption = openList;",
    "a mousedown on the dropdown's option": 'const selectClick = new NativeMouseEvent("mousedown", {',
    "a key code added to the dropdown's key": "                  code: keyName,\n                  keyCode: 13,",
    "a dropdown click guard that is always true": "                isSafeTypeaheadActivation(context, selectOption, openList) || true\n              ) {",
    "a negated dropdown click guard": "                !isSafeTypeaheadActivation(context, selectOption, openList)\n              ) {",
    "a reassignable dropdown input": "let selectInput = target.control;",
    "a parameter shadowing the dropdown input": "const sendSelectKeys = [(closing: boolean, selectInput: Element = document.body): void => {",
    "Escape sent whatever the list's state": "              sendSelectKeys(true);\n              if (!selectOpen()) sendSelectKeys(false);",
    "typing into another element": 'if (!typeaheadSetValue(selectInput.form!.lastElementChild as HTMLInputElement, typed)) return failed("UNEXPECTED_ACTIVITY");',
    "re-binding the writer's target":
      "          if (isSelectTarget) for (const target of [{ ...candidate.writerTargets.get(request.normalizedFieldKey)!, control: candidate.fields[0].control }]) {",
    "Escape sent in a loop":
      "                pending.closeKeysSent = true;\n                for (let round = 0; round < 3; round += 1) sendSelectKeys(true);\n              }\n              // Asked after",
    "an extra ArrowDown after the pick":
      "                nativeApply(nativeDispatchEvent, selectOption, [selectClick]);\n              }\n              if (!selectOpen()) sendSelectKeys(false);",
    "changing what Fill types": 'const typed = savedAnswer + " extra";',
    "changing the saved answer": 'const savedAnswer = (request.proposal as Readonly<{ value: string }>).value + " extra";',
    "a loop around the Escape guard":
      "              for (let round = 0; round < 3; round += 1) if (!pending.closeKeysSent && selectOpen()) {\n                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              return selectPending();",
    "a loop around the ArrowDown guard":
      "              for (let round = 0; round < 3; round += 1) if (!selectOpen()) sendSelectKeys(false);",
    "Escape sent from a callback":
      "                pending.closeKeysSent = true;\n                [0, 1, 2].forEach(() => { if (!pending!.closeKeysSent && selectOpen()) { pending!.closeKeysSent = true; sendSelectKeys(true); } });\n              }\n              return selectPending();",
    "a loop around the key loop": "              for (const round of [0, 1, 2]) for (const [keyType, keyName] of selectKeys) {",
    "a forged request":
      '            const request = { ...value.request, proposal: { kind: "SCALAR", value: "Yes" } };\n            const selectInput = target.control;',
    "leaving the field in a loop":
      '              for (let round = 0; round < 3; round += 1) leaveSelect("NO_MATCHING_OPTION");\n              if (nativeNow() >= pending.deadline) return leaveSelect("NO_MATCHING_OPTION");',
    "Escape on every poll":
      "              if (selectOpen()) {\n                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              return selectPending();",
    "a dropdown read as another kind": '            const selectParts = { ...liveSelect, mode: "SEARCHABLE" as const };',
    "a shadowed pending":
      "              if (!selectOpen()) sendSelectKeys(false);\n              { const pending = null; if (pending === null) { if (!selectOpen()) sendSelectKeys(false); } }",
    "the Escape flag reset":
      "              pending.closeKeysSent = false;\n              if (!pending.closeKeysSent && selectOpen()) {\n                pending.closeKeysSent = true;\n                sendSelectKeys(true);\n              }\n              return selectPending();",
    "the approved answer changed in place":
      '            (request.proposal as { value: string }).value = "No";\n            const savedAnswer = (request.proposal as Readonly<{ value: string }>).value;',
    "other parts to match": '              const savedParts = placeParts(context, "No");',
    "a match against other parts": 'matchSelectOption(context, listed, placeParts(context, "No"))',
    "a list always open": "const selectOpen = [(): boolean => true][0];",
    "leaving through a wrapper":
      '              const leaveOnce = [() => leaveSelect("NO_MATCHING_OPTION")][0];\n              if (nativeNow() >= pending.deadline) { leaveOnce(); return leaveOnce(); }',
    "a pending state rebuilt":
      '              pending = { ...pending, savedParts: placeParts(context, "No") };\n              const openList = reactSelectListbox(context, selectInput, selectParts);'
  };
  for (const [label, original, expected] of variants) {
    assert.ok(source.includes(original.replaceAll("\\n", "\n")), `${label}: fixture anchor exists`);
    const changed = source.replace(original.replaceAll("\\n", "\n"), replacements[label].replaceAll("\\n", "\n"));
    const violations = protectedWorldTypeaheadActivationViolations(changed);
    assert.ok(violations.some((violation) => expected.test(violation)), `${label}: ${violations.join("; ")}`);
  }
  for (const [label, snippet, expected] of [
    ["a click", "target.control.click();", /prohibited page action click/u],
    ["a focus", "typeaheadInput.focus();", /prohibited page action focus/u],
    ["a submit", "form.requestSubmit();", /prohibited page action requestSubmit/u],
    ["a navigation", "protectedWindow.location.assign(url);", /prohibited (page action assign|location call)/u],
    ["a keyboard event", "new NativeKeyboardEvent(\"keydown\", {});", /NativeKeyboardEvent may only build the dropdown's key events/u],
    ["an Enter key", "const key = \"Enter\";", /the world never names the Enter key/u],
    ["a focus event", "new FocusEvent(\"focus\");", /prohibited event constructor FocusEvent/u],
    ["another mouse event", "new NativeMouseEvent(\"click\", {});", /NativeMouseEvent may only build/u],
    ["a dispatch outside the writer", "nativeApply(nativeDispatchEvent, document, [event]);", /only inside the atomic writer/u],
    // Aliases around the pins (security review, finding 5).
    ["a click through a prototype", "const a = HTMLElement.prototype.click; nativeApply(a, el, []);", /prohibited prototype page action click/u],
    ["a submit through a prototype", "nativeApply(HTMLFormElement.prototype[\"requestSubmit\"], form, []);", /prohibited prototype page action requestSubmit/u],
    ["a second dispatch capture", "const again = EventTarget.prototype.dispatchEvent;", /prohibited prototype page action dispatchEvent/u],
    ["a constructed event", "Reflect.construct(MouseEvent, [\"click\"]);", /prohibited Reflect\.construct/u],
    ["a parenthesized constructor", "new (NativeMouseEvent)(\"click\", {});", /plain name/u],
    ["a UI event global", "const E = KeyboardEvent;", /prohibited UI event KeyboardEvent/u]
  ] as const) {
    const changed = source.replace(
      "    const placeAliasCanonical = new Map<string, string>(limits.placeAliases);",
      `    const placeAliasCanonical = new Map<string, string>(limits.placeAliases);\n    const injected = () => { ${snippet} };`
    );
    assert.notEqual(changed, source, label);
    const violations = protectedWorldTypeaheadActivationViolations(changed);
    assert.ok(violations.some((violation) => expected.test(violation)), `${label}: ${violations.join("; ")}`);
  }
});

// Security re-check R3: indirect forms the scanner can catch. Each one could otherwise reach a
// page action, an event constructor or an event factory without naming it where the rules look.
// The scanner stays best-effort (see protectedWorldTypeaheadActivationViolations); the seal
// digest is the backstop.
test("indirect page actions, descriptors, computed global keys and event factories are rejected", async () => {
  const source = await readFile(repositoryPath(WORLD_PATH), "utf8");
  for (const [label, snippet, expected] of [
    // A prototype held in a variable, passed along, or indexed by a computed key.
    ["a prototype held in a variable", "const proto = HTMLElement.prototype; nativeApply(proto[name], el, []);", /a prototype may only be read one named member at a time/u],
    ["a prototype passed along", "nativeApply(nativeGetOwnPropertyDescriptor, null, [HTMLElement.prototype, name]);", /a prototype may only be read one named member at a time/u],
    ["a prototype indexed by a computed key", "const f = HTMLElement.prototype[name];", /a prototype may only be read one named member at a time/u],
    ["a parenthesized prototype", "const f = (HTMLElement.prototype).click;", /a prototype may only be read one named member at a time/u],
    // A page action read, not called, or destructured.
    ["a page action read without a call", "const f = typeaheadOption.click; nativeApply(f, typeaheadOption, []);", /prohibited page action click/u],
    ["a page action by a literal key", "const f = typeaheadOption[\"click\"];", /prohibited page action click/u],
    ["a destructured page action", "const { click } = typeaheadOption;", /prohibited page action click/u],
    ["a renamed destructured submit", "const { requestSubmit: go } = form;", /prohibited page action requestSubmit/u],
    // Object.getOwnPropertyDescriptor and its relatives.
    ["a page action's descriptor", "const d = nativeGetOwnPropertyDescriptor(HTMLElement.prototype, \"click\");", /a property descriptor may only be read by a literal name that is no page action/u],
    ["a descriptor by a computed name", "const d = nativeGetOwnPropertyDescriptor(HTMLElement.prototype, \"cli\" + \"ck\");", /a property descriptor may only be read by a literal name that is no page action/u],
    ["Object.getOwnPropertyDescriptor itself", "const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);", /a property descriptor may only be read by a literal name that is no page action/u],
    ["a second descriptor capture", "const g = Object.getOwnPropertyDescriptor;", /getOwnPropertyDescriptor may only be captured once/u],
    ["the descriptor reader passed along", "const g = nativeGetOwnPropertyDescriptor;", /nativeGetOwnPropertyDescriptor may only be called directly/u],
    ["every descriptor at once", "const all = Object.getOwnPropertyDescriptors(el);", /prohibited reflection getOwnPropertyDescriptors/u],
    ["a prototype by getPrototypeOf", "const p = Object.getPrototypeOf(typeaheadOption);", /prohibited reflection getPrototypeOf/u],
    ["a prototype by __proto__", "const p = typeaheadOption.__proto__;", /prohibited reflection __proto__/u],
    ["a getter lookup", "const g = typeaheadOption.__lookupGetter__(name);", /prohibited reflection __lookupGetter__/u],
    ["Reflect.get", "const E = Reflect.get(globalThis, name);", /Reflect may only be captured as nativeApply/u],
    ["Reflect.getOwnPropertyDescriptor", "const d = Reflect.getOwnPropertyDescriptor(el, name);", /Reflect may only be captured as nativeApply/u],
    // Computed keys on a global.
    ["a computed globalThis key", "const E = globalThis[\"Keyboard\" + \"Event\"]; new E(\"keydown\");", /a global may not be read by a computed key/u],
    ["a computed window key", "const E = protectedWindow[name];", /a global may not be read by a computed key/u],
    ["a computed defaultView key", "const E = document.defaultView[name];", /a global may not be read by a computed key/u],
    ["a literal globalThis key", "const E = globalThis[\"KeyboardEvent\"];", /prohibited UI event KeyboardEvent/u],
    ["a UI event read from a global", "const E = protectedWindow.KeyboardEvent;", /prohibited UI event KeyboardEvent/u],
    ["a UI event destructured from a global", "const { PointerEvent: P } = globalThis;", /prohibited UI event PointerEvent/u],
    // document.createEvent and the init*Event family.
    ["document.createEvent", "const e = document.createEvent(\"MouseEvents\");", /prohibited event factory createEvent/u],
    ["initMouseEvent", "e.initMouseEvent(\"click\", true, true);", /prohibited event factory initMouseEvent/u],
    ["initEvent", "e.initEvent(\"submit\", true, true);", /prohibited event factory initEvent/u],
    ["a destructured createEvent", "const { createEvent } = document;", /prohibited event factory createEvent/u],
    // Code built from text.
    ["Function", "const run = Function(\"return 1\");", /prohibited dynamic code Function/u],
    ["eval", "eval(\"1\");", /prohibited dynamic code eval/u],
    // The independent review of these fixes (finding 6): aliases of the captured event
    // intrinsics, other constructors, and the remaining reflective, timer, global and navigation
    // forms.
    ["a subclassed mouse event", "class T extends NativeMouseEvent {}", /NativeMouseEvent may only be constructed by name/u],
    ["an aliased plain event", "const E = NativeEvent;", /NativeEvent may only be constructed by name/u],
    ["a submit event outside the writer", "new NativeEvent(\"submit\", {});", /NativeEvent may only build the writer's input and change events/u],
    ["an aliased preventDefault", "const p = nativePreventDefault;", /nativePreventDefault may only be applied through nativeApply/u],
    ["another constructor", "const p = new Proxy({}, {});", /a constructor outside the reviewed list: Proxy/u],
    ["a computed prototype key", "const p = HTMLElement[\"proto\" + \"type\"];", /a constructor may not be read by a computed key/u],
    ["a destructured prototype", "const { prototype: p } = HTMLElement;", /a prototype may only be read one named member at a time/u],
    ["Function from a global", "const run = globalThis.Function(\"return 1\");", /prohibited dynamic code Function/u],
    ["eval from the window", "protectedWindow.eval(\"1\");", /prohibited dynamic code eval/u],
    ["a function's constructor", "const run = (() => 0).constructor(\"return 1\");", /prohibited reflection constructor/u],
    ["a timer given text", "setTimeout(\"1\", 0);", /a timer runs only a function written in place/u],
    ["an aliased global", "const g = globalThis; const E = g[name];", /globalThis may only be read member by member/u],
    ["an aliased window", "const w = protectedWindow;", /protectedWindow may not be aliased or passed along/u],
    ["navigation by assignment", "protectedWindow.location.href = url;", /prohibited navigation or markup write href/u],
    ["the href setter's descriptor", "const d = nativeGetOwnPropertyDescriptor(Location.prototype, \"href\");", /a property descriptor may only be read by a literal name that is no page action/u],
    ["markup injection", "element.innerHTML = markup;", /prohibited navigation or markup write innerHTML/u],
    ["a form reset", "form.reset();", /prohibited page action reset/u],
    ["history navigation", "history.back();", /prohibited page action back/u],
    ["a popover", "element.showPopover();", /prohibited page action showPopover/u],
    // The second review round (N2): DOM building, window and location aliases, imports, built keys.
    ["a script element", "const tag = document.createElement(\"script\");", /prohibited page action createElement/u],
    ["an inline handler", "element.setAttribute(\"onerror\", code);", /prohibited page action setAttribute/u],
    ["an appended node", "document.body.append(node);", /prohibited page action append/u],
    ["an inserted element", "element.insertAdjacentElement(\"afterend\", node);", /prohibited page action insertAdjacentElement/u],
    ["a parsed fragment", "const f = range.createContextualFragment(markup);", /prohibited page action createContextualFragment/u],
    ["a text write", "tag.textContent = code;", /prohibited DOM write textContent/u],
    ["a handler property", "element.onclick = handler;", /prohibited DOM write onclick/u],
    ["a message out", "protectedWindow.postMessage(data, \"*\");", /prohibited page action postMessage/u],
    ["the window's parent", "const p = parent; const E = p[name];", /parent may only be read member by member/u],
    ["the window through self", "const w = protectedWindow.self;", /the window may not be reached through self/u],
    ["the window through defaultView", "const w = document.defaultView;", /the window may not be reached through defaultView/u],
    ["the window through valueOf", "const w = nativeApply(Object.prototype.valueOf, protectedWindow, []);", /protectedWindow may not be aliased or passed along/u],
    ["a location alias", "const l = protectedWindow.location; l.replace(url);", /location may only be read for its protocol and hostname/u],
    ["a location descriptor", "const d = nativeGetOwnPropertyDescriptor(protectedWindow.location, \"replace\");", /location may only be read for its protocol and hostname/u],
    ["the local location's other members", "const location = protectedWindow.location; location.replace(url);", /location may only be read for its protocol and hostname/u],
    ["a dynamic import", "import(\"data:text/javascript,1\");", /prohibited dynamic import/u],
    ["a key built by concatenation", "const run = (() => 0)[\"con\" + \"structor\"];", /a member may not be read by a key built at run time/u],
    ["a key built by a template", "const run = (() => 0)[`con${tail}`];", /a member may not be read by a key built at run time/u],
    ["a key built by a call", "const run = (() => 0)[[\"con\", \"structor\"].join(\"\")];", /a member may not be read by a key built at run time/u]
  ] as const) {
    const changed = source.replace(
      "    const placeAliasCanonical = new Map<string, string>(limits.placeAliases);",
      `    const placeAliasCanonical = new Map<string, string>(limits.placeAliases);\n    const injected = () => { ${snippet} };`
    );
    assert.notEqual(changed, source, label);
    const violations = protectedWorldTypeaheadActivationViolations(changed);
    assert.ok(violations.some((violation) => expected.test(violation)), `${label}: ${violations.join("; ")}`);
  }
});

// The second review round (N1): the activation's own event, carried under another name to
// another element (with one other dispatch removed, so the count still matches), would send an
// uncancelled click to Submit. Every dispatch site is pinned to its exact target and event.
test("the activation event cannot be carried to another element", async () => {
  const source = await readFile(repositoryPath(WORLD_PATH), "utf8");
  const anchor = '                if (activationType === "click") nativeApply(nativePreventDefault, activationEvent, []);';
  const removed = "          nativeApply(nativeDispatchEvent, target.control, [changeEvent]);";
  assert.ok(source.includes(anchor) && source.includes(removed), "fixture anchors exist");
  const changed = source
    .replace(
      anchor,
      `                const carried = activationEvent; if (activationType === "click") nativeApply(nativeDispatchEvent, typeaheadInput.form!.lastElementChild!, [carried]);\n${anchor}`
    )
    .replace(removed, "");
  const violations = protectedWorldTypeaheadActivationViolations(changed);
  for (const expected of [
    /the writer's dispatch sites must stay exactly/u,
    /activationEvent may only be cancelled and dispatched/u,
    /dispatched event carried must be a const built by a captured event constructor/u
  ]) {
    assert.ok(violations.some((violation) => expected.test(violation)), `${expected}: ${violations.join("; ")}`);
  }
});

// The independent review of these fixes (finding 6): one line inside the writer that aliased
// the captured mouse event and dispatch would have sent an uncancelled click to Submit.
test("aliasing the captured event intrinsics inside the writer is rejected", async () => {
  const source = await readFile(repositoryPath(WORLD_PATH), "utf8");
  const anchor = "              const typeaheadOption = match.option;";
  assert.ok(source.includes(anchor), "fixture anchor exists");
  const changed = source.replace(
    anchor,
    `${anchor}\n              const M = NativeMouseEvent; const D = nativeDispatchEvent;\n              nativeApply(D, typeaheadInput.form!.lastElementChild, [new M("click", { bubbles: true })]);`
  );
  const violations = protectedWorldTypeaheadActivationViolations(changed);
  for (const expected of [
    /NativeMouseEvent may only be constructed by name/u,
    /nativeDispatchEvent may only be applied through nativeApply/u,
    /a constructor outside the reviewed list: M/u
  ]) {
    assert.ok(violations.some((violation) => expected.test(violation)), `${expected}: ${violations.join("; ")}`);
  }
});

test("representative asynchronous and generic browser writer authority is rejected", () => {
  const violations = protectedWorldAtomicWriterViolations(`
    class SyntheticCapability {
      async writeCandidateField(control: HTMLElement, form: HTMLFormElement) {
        await Promise.resolve();
        setTimeout(() => undefined, 0);
        void fetch("/");
        document.querySelector("input");
        document.getElementById("target");
        control.click();
        control.focus();
        control.dispatchEvent(new MouseEvent("click"));
        form.submit();
      }
    }
  `);

  for (const expected of [
    "must be synchronous",
    "may not await",
    "prohibited call Promise",
    "prohibited call setTimeout",
    "prohibited call fetch",
    "prohibited method querySelector",
    "prohibited method getElementById",
    "prohibited method click",
    "prohibited method focus",
    "prohibited method dispatchEvent",
    "prohibited authority MouseEvent",
    "prohibited method submit"
  ]) {
    assert.ok(
      violations.some((violation) => violation.includes(expected)),
      `missing synthetic atomic-writer violation: ${expected}`
    );
  }
});

test("writer current-state intrinsics cannot escape or bypass nativeApply", () => {
  const violations = protectedWorldAtomicWriterViolations(`
    const nativeInputValueGet = () => "";
    const nativeInputValueSet = () => undefined;
    const nativeTextAreaValueGet = () => "";
    const nativeTextAreaValueSet = () => undefined;
    const nativeOptionSelectedGet = () => false;
    const nativeOptionSelectedSet = () => undefined;
    const nativeOptionValueGet = () => "";
    function leak() { void nativeInputValueGet; }
    class SyntheticCapability {
      writeCandidateField() { void nativeOptionValueGet; }
    }
  `);

  assert.ok(
    violations.some((violation) => violation.includes("escaped atomic writer: nativeInputValueGet")),
    "current-state getters must not escape the atomic writer"
  );
  assert.ok(
    violations.some((violation) => violation.includes("non-nativeApply use: nativeOptionValueGet")),
    "current-state access inside the writer must use nativeApply"
  );
});

test("the protected capability bootstrap exposes exactly the reviewed V2 methods", () => {
  assertExactCapabilityMethods(PROTECTED_BROWSER_CAPABILITY_METHODS);
  assert.ok(
    protectedBrowserWorldBootstrapSource().includes(
      '"methods":' + JSON.stringify(EXPECTED_CAPABILITY_METHODS)
    ),
    "The generated protected-world bootstrap must receive the exact reviewed capability method list."
  );
});

// The world names attachments only by this exact anchored pattern: ASCII letters and digits in
// hyphen-separated runs of at most 80 characters, then one of the two fixed suffixes. The
// pattern lives in fill-document-delivery.ts so the route, the companion and the extension
// share it; pinning its text here gives it the same friction as the sealed sources.
const REVIEWED_ATTACHMENT_FILE_NAME_PATTERN =
  "^(?:[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,79}-)?(?:Resume|Cover-Letter)\\.docx$";

test("the world accepts attachment names only by the one reviewed strict pattern", () => {
  assert.equal(PROTECTED_ATTACHMENT_FILE_NAME_PATTERN, REVIEWED_ATTACHMENT_FILE_NAME_PATTERN);
  assert.equal(PROTECTED_ATTACHMENT_FILE_NAME_MAX_LENGTH, 98);
  const bootstrap = protectedBrowserWorldBootstrapSource();
  assert.ok(
    bootstrap.includes('"attachmentFileNamePattern":' + JSON.stringify(REVIEWED_ATTACHMENT_FILE_NAME_PATTERN)),
    "The generated protected-world bootstrap must receive the exact reviewed attachment-name pattern."
  );
  assert.ok(bootstrap.includes('"attachmentFileNameMaxLength":98'));
  assert.equal(bootstrap.includes("attachmentFileNames"), false);
  const pattern = new RegExp(REVIEWED_ATTACHMENT_FILE_NAME_PATTERN, "u");
  for (const name of ["Resume.docx", "Cover-Letter.docx", "Ada-Example-Resume.docx", "Ada-Example-Cover-Letter.docx"]) {
    assert.ok(pattern.test(name), name);
  }
  for (const name of ["../Resume.docx", "a.b-Resume.docx", "a b-Resume.docx", "a--b-Resume.docx", "Resume.docx\n", "a\\b-Resume.docx"]) {
    assert.equal(pattern.test(name), false, JSON.stringify(name));
  }
});

test("an extra protected capability method is rejected", () => {
  assert.throws(
    () => assertExactCapabilityMethods([...EXPECTED_CAPABILITY_METHODS, "submit"]),
    /exact reviewed V2 allowlist/u
  );
});

test("the protected session public API remains the exact reviewed V2 surface", async () => {
  const methods = protectedSessionPublicMethods(await readFile(repositoryPath(SESSION_PATH), "utf8"));
  assert.deepEqual(
    methods,
    [...EXPECTED_PROTECTED_SESSION_METHODS],
    "Protected session public methods must match the exact bounded V2 surface and must not add generic interaction, navigation, submission, upload, keyboard, or caller-supplied evaluation authority."
  );
});

test("Commit 2E activation adds no employer interaction, upload, or submission primitive", async () => {
  const paths = COMMIT_2E_ACTIVATION_ROOTS;
  const graphSources = await productionReachabilityFixtures();
  const sourceByPath = new Map(graphSources.map((fixture) => [fixture.path, fixture.source]));
  const sources = paths.map((path) => ({ path, source: sourceByPath.get(path) ?? "" }));

  assert.deepEqual(
    commit2EActivationAuthorityViolations(graphSources),
    [],
    "the Commit 2E activation graph must not gain employer action authority"
  );

  const component = sources.find((fixture) => fixture.path === "components/application-browser-control.tsx")!.source;
  const coordinator = sources.find((fixture) => fixture.path === "lib/application-browser/coordinator.ts")!.source;
  const bridge = sources.find((fixture) => fixture.path === "lib/application-browser/control-bridge.ts")!.source;
  const companion = sources.find((fixture) => fixture.path === "scripts/application-browser-companion.ts")!.source;
  assert.equal(
    component.match(/binding\(\{ type: "FILL_APPROVED_FIELDS" \}\)/gu)?.length,
    1,
    "the explicit control action must invoke the existing binding exactly once"
  );
  assert.equal(
    coordinator.match(/this\.fillApprovedFields\(assertActive\)/gu)?.length,
    1,
    "the coordinator command must reuse exactly one guarded Fill orchestration entry"
  );
  assert.equal(bridge.includes("FILL_APPROVED_FIELDS"), false, "the generic trusted bridge needs no Fill-specific authority");
  assert.equal(companion.includes("FILL_APPROVED_FIELDS"), false, "the existing companion needs no second Fill path");
});

test("Commit 2E activation authority scanner detects representative indirect and transitive variants", () => {
  const cases: ReadonlyArray<Readonly<{
    name: string;
    fixtures: readonly SourceFixture[];
  }>> = [
    { name: "direct dot call", fixtures: [{ path: "root.ts", source: "employer.click();" }] },
    { name: "bracket property call", fixtures: [{ path: "root.ts", source: 'employer["click"]();' }] },
    { name: "aliased destructured call", fixtures: [{ path: "root.ts", source: "const { focus: takeFocus } = employer; takeFocus();" }] },
    {
      name: "transitive imported helper",
      fixtures: [
        { path: "root.ts", source: 'import { interact } from "./helper"; interact();' },
        { path: "helper.ts", source: "export function interact() { employer.dblclick(); }" }
      ]
    },
    { name: "keyboard alternate method", fixtures: [{ path: "root.ts", source: "page.keyboard.insertText('private');" }] },
    { name: "mouse pointer alternate method", fixtures: [{ path: "root.ts", source: "page.mouse.move(10, 20);" }] },
    { name: "navigation", fixtures: [{ path: "root.ts", source: "page.goForward();" }] },
    { name: "generic evaluation", fixtures: [{ path: "root.ts", source: "page.evaluate(() => employer.mutate());" }] },
    { name: "prototype submit", fixtures: [{ path: "root.ts", source: "HTMLFormElement.prototype.submit.call(form);" }] },
    { name: "reflected prototype submit", fixtures: [{ path: "root.ts", source: "Reflect.apply(HTMLFormElement.prototype.submit, form, []);" }] },
    { name: "reflected submit", fixtures: [{ path: "root.ts", source: 'Reflect.get(form, "requestSubmit").call(form);' }] },
    { name: "submit event dispatch", fixtures: [{ path: "root.ts", source: 'form.dispatchEvent(new Event("formdata"));' }] },
    { name: "popup", fixtures: [{ path: "root.ts", source: 'window["open"]("https://employer.invalid");' }] },
    { name: "file chooser", fixtures: [{ path: "root.ts", source: 'page.waitForEvent("filechooser");' }] },
    { name: "upload", fixtures: [{ path: "root.ts", source: 'input["setInputFiles"]("private.pdf");' }] },
    { name: "CDP upload", fixtures: [{ path: "root.ts", source: 'cdp.send("DOM.setFileInputFiles", {});' }] }
  ];

  const missed = cases
    .filter((fixtureCase) => commit2EActivationAuthorityViolations(fixtureCase.fixtures, ["root.ts"]).length === 0)
    .map((fixtureCase) => fixtureCase.name);
  assert.deepEqual(missed, []);
});

test("Commit 2E activation authority scanner rejects an escaped CommonJS require loader", () => {
  const violations = commit2EActivationAuthorityViolations([
    { path: "root.ts", source: 'const load = require; load("./helper");' },
    { path: "helper.ts", source: "export function interact() { employer.click(); }" }
  ], ["root.ts"]);

  assert.ok(
    violations.some((violation) => violation.includes("CommonJS require loader alias/escape is not permitted")),
    `expected an escaped-require violation; observed ${JSON.stringify(violations)}`
  );
});

test("Commit 2E activation authority scanner rejects representative bare require escapes", () => {
  const cases = [
    { name: "const alias", source: "const load = require;" },
    { name: "assignment alias", source: "let load; load = require;" },
    { name: "argument escape", source: "someFn(require);" },
    { name: "object escape", source: "const loaders = { load: require };" },
    { name: "bound alias", source: "const load = require.bind(null);" }
  ] as const;

  const missed = cases
    .filter(({ source }) => !commit2EActivationAuthorityViolations(
      [{ path: "root.ts", source }],
      ["root.ts"]
    ).some((violation) => violation.includes("CommonJS require loader alias/escape is not permitted")))
    .map(({ name }) => name);

  assert.deepEqual(missed, []);
});

test("Commit 2E activation authority scanner preserves direct literal require traversal", () => {
  for (const source of [
    'require("./helper");',
    'const helper = require("./helper");',
    'const { helper } = require("./helper");'
  ]) {
    const violations = commit2EActivationAuthorityViolations([
      { path: "root.ts", source },
      { path: "helper.ts", source: "employer.click();" }
    ], ["root.ts"]);

    assert.ok(
      violations.some((violation) => violation.includes("helper.ts:1:1: prohibited employer click")),
      `expected direct require traversal into helper.ts; observed ${JSON.stringify(violations)}`
    );
    assert.equal(
      violations.some((violation) => violation.includes("CommonJS require loader alias/escape is not permitted")),
      false,
      `direct literal require must not be rejected; observed ${JSON.stringify(violations)}`
    );
  }
});

test("Commit 2E activation authority scanner does not confuse require names with loader escapes", () => {
  for (const source of [
    'obj.require("./helper");',
    'something["require"]("./helper");',
    "function require(input: string) { return input; }",
    "const require = (input: string) => input;",
    "const object = { require: localLoader };"
  ]) {
    const violations = commit2EActivationAuthorityViolations([{ path: "root.ts", source }], ["root.ts"]);
    assert.equal(
      violations.some((violation) => violation.includes("CommonJS require loader alias/escape is not permitted")),
      false,
      `non-loader require syntax must not be rejected; observed ${JSON.stringify(violations)}`
    );
  }
});

test("Commit 2E activation authority scanner allows each reviewed navigation site at most once", () => {
  const violations = commit2EActivationAuthorityViolations([{
    path: "scripts/application-browser-companion.ts",
    source: `
      export async function runApplicationBrowserCompanion() {
        await controlPage.goto(trustedUrl, { waitUntil: "domcontentloaded" });
        await controlPage.goto(trustedUrl, { waitUntil: "domcontentloaded" });
      }
    `
  }], ["scripts/application-browser-companion.ts"]);

  assert.ok(
    violations.some((violation) => violation.includes("reviewed navigation call site may appear only once")),
    "duplicating an exact allowlisted navigation call must not expand authority"
  );
});

test("production contains no removed writer module or writer-authority API", async () => {
  for (const path of REMOVED_WRITER_PATHS) {
    await assert.rejects(access(repositoryPath(path)), { code: "ENOENT" });
  }
  assertNoObsoleteWriterSurface(await productionSourceFixtures());
});

test("representative removed writer paths, imports, and APIs are rejected", () => {
  for (const fixture of [
    { path: REMOVED_WRITER_PATHS[0], source: "" },
    {
      path: "lib/application-browser/coordinator.ts",
      source: 'import { installTrustedFormFillDomCapability } from "@/lib/application-browser/form-fill-dom";'
    },
    {
      path: "lib/application-browser/reintroduced-writer.ts",
      source: "export async function writeApplicationFormField() {}"
    }
  ]) {
    assert.throws(
      () => assertNoObsoleteWriterSurface([fixture]),
      /removed browser-write modules or writer-authority APIs/u
    );
  }
});

test("protected source has no runImmediately or required uniqueContextId dependency", async () => {
  assertNoExperimentalLiterals(await Promise.all(PROTECTED_SOURCE_PATHS.map(async (path) => ({
    path,
    source: await readFile(repositoryPath(path), "utf8")
  }))));
});

test("representative prohibited experimental literals are rejected", () => {
  for (const literal of PROHIBITED_EXPERIMENTAL_LITERALS) {
    assert.throws(
      () => assertNoExperimentalLiterals([{
        path: SESSION_PATH,
        source: "const registration = { " + literal + ": true };"
      }]),
      /must not depend on runImmediately or required uniqueContextId/u
    );
  }
});

test("synthetic alias and relative reachability detects the legacy DOM inspection module", () => {
  const violations = productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'import "@/lib/application-browser/inspection-entry";'
    },
    {
      path: "lib/application-browser/inspection-entry.ts",
      source: 'export * from "./form-inspection-dom";'
    },
    {
      path: "lib/application-browser/form-inspection-dom.ts",
      source: "export function extractSafeApplicationForm() {}"
    }
  ]);

  assert.ok(violations.some((violation) => violation.includes("form-inspection-dom.ts")));
  assert.ok(violations.some((violation) => violation.includes("extractSafeApplicationForm")));
});

test("synthetic extensionless index TSX reachability detects every forbidden inspection authority", () => {
  const violations = productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'import "../lib/inspection-authority";'
    },
    {
      path: "lib/inspection-authority/index.tsx",
      source: `
        type A = SafeApplicationFormExtraction;
        type B = SafeDomFieldReference;
        type C = OwnedFormSemanticObserver;
        type D = ElementHandle;
        const observer = createPageSemanticObserver;
        const attached = isHandleAttached;
        page.evaluateHandle(() => null);
        remoteHandle.evaluate(() => null);
      `
    }
  ]);

  for (const authority of [
    "SafeApplicationFormExtraction",
    "SafeDomFieldReference",
    "OwnedFormSemanticObserver",
    "ElementHandle",
    "createPageSemanticObserver",
    "isHandleAttached",
    ".evaluateHandle()",
    ".evaluate()"
  ]) {
    assert.ok(
      violations.some((violation) => violation.includes(authority)),
      `missing synthetic violation for ${authority}`
    );
  }
});

test("synthetic bound and indirect evaluate access cannot alias forbidden inspection authority", () => {
  const violations = productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'import "@/lib/application-browser/inspection-alias";'
    },
    {
      path: "lib/application-browser/inspection-alias.ts",
      source: `
        const invoke = page.evaluate.bind(page);
        const invokeHandle = remoteHandle["evaluateHandle"].call(remoteHandle, () => null);
        void invoke;
        void invokeHandle;
      `
    }
  ]);

  assert.ok(violations.some((violation) => violation.includes(".evaluate")));
  assert.ok(violations.some((violation) => violation.includes(".evaluateHandle")));
});

test("synthetic object destructuring cannot alias forbidden inspection authority", () => {
  const violations = productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'import "@/lib/application-browser/destructured-inspection";'
    },
    {
      path: "lib/application-browser/destructured-inspection.ts",
      source: `
        const { evaluate: invoke } = page;
        const { evaluateHandle } = remoteHandle;
        void invoke;
        void evaluateHandle;
      `
    }
  ]);

  assert.ok(violations.some((violation) => violation.includes(".evaluate")));
  assert.ok(violations.some((violation) => violation.includes(".evaluateHandle")));
});

test("synthetic unresolved repository-local imports fail the reachability graph closed", () => {
  const violations = productionInspectionAuthorityViolations([{
    path: "scripts/application-browser-companion.ts",
    source: 'export * from "@/tests/inspection-bridge";'
  }]);

  assert.ok(violations.some((violation) => violation.includes("unresolved repository-local import")));
});

test("synthetic two-argument dynamic imports remain in the reachability graph", () => {
  const violations = productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'void import("@/lib/application-browser/dynamic-inspection", {});'
    },
    {
      path: "lib/application-browser/dynamic-inspection.ts",
      source: "type LegacyAuthority = ElementHandle;"
    }
  ]);

  assert.ok(violations.some((violation) => violation.includes("ElementHandle")));
});

test("synthetic import type nodes remain in the reachability graph", () => {
  const violations = productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'type LegacyOracle = typeof import("@/lib/application-browser/form-inspection-dom");'
    },
    {
      path: "lib/application-browser/form-inspection-dom.ts",
      source: "export const legacyOracle = true;"
    }
  ]);

  assert.ok(violations.some((violation) => violation.includes("form-inspection-dom.ts")));
});

test("reachability inventory retains repository-local TS and TSX bridge directories", async () => {
  const inventory = new Set((await productionReachabilityFixtures()).map((fixture) => fixture.path));

  assert.equal(inventory.has("tests/application-browser-no-submit-policy.test.ts"), true);
});

test("synthetic reachability traverses a repository-local tests-directory bridge", () => {
  const violations = productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'import "@/tests/inspection-bridge";'
    },
    {
      path: "tests/inspection-bridge.ts",
      source: 'export * from "../lib/application-browser/form-inspection-dom";'
    },
    {
      path: "lib/application-browser/form-inspection-dom.ts",
      source: "export function extractSafeApplicationForm() {}"
    }
  ]);

  assert.ok(violations.some((violation) => violation.includes("form-inspection-dom.ts")));
});

test("sealed CDP Runtime.evaluate strings are not mistaken for Playwright or handle authority", () => {
  assert.deepEqual(productionInspectionAuthorityViolations([
    {
      path: "scripts/application-browser-companion.ts",
      source: 'import "@/lib/application-browser/protected-browser-session";'
    },
    {
      path: "lib/application-browser/protected-browser-session.ts",
      source: 'cdp.send("Runtime.evaluate", { expression: "safe sealed source" });'
    }
  ]), []);
});

test("the companion production graph cannot reach legacy inspection authority", async () => {
  assert.deepEqual(
    productionInspectionAuthorityViolations(await productionReachabilityFixtures()),
    [],
    "Production INSPECT_FORM reachability must remain protected-only."
  );
});
