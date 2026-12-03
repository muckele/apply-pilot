import assert from "node:assert/strict";

import type { CDPSession, Page } from "playwright";

import {
  PROTECTED_BROWSER_CAPABILITY_PROPERTY,
  protectedBrowserWorldBootstrapSource
} from "@/lib/application-browser/protected-browser-world";
import type { ProtectedWriterTargetBinding } from "@/lib/application-browser/protected-browser-session";
import { applicationFormInspectionReportSchema } from "@/lib/application-runs/form-inspection";
import { buildExtensionWriterBindings } from "@/lib/browser-extension/writer-bindings";

// Drives the sealed protected world directly, in its own CDP isolated world, with no session or
// service-worker check in front of it. Tests use it to prove the world's own last-boundary
// checks: whatever a caller sends, the world itself refuses what it must.

export type DirectProtectedWorld = Readonly<{
  call(method: string, input?: unknown): Promise<unknown>;
  // Extract, derive the server's bindings from the raw report, and seal them.
  readAndSeal(authoritativeApplyHost: string): Promise<Readonly<{
    candidateId: number;
    bindings: readonly ProtectedWriterTargetBinding[];
    // The binding for the one field with this exact question.
    bindingFor(question: string): ProtectedWriterTargetBinding;
  }>>;
  detach(): Promise<void>;
}>;

export async function installDirectProtectedWorld(page: Page): Promise<DirectProtectedWorld> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
    worldName: "direct-protected-world-test"
  });
  const installed = await cdp.send("Runtime.evaluate", {
    contextId: executionContextId,
    expression: protectedBrowserWorldBootstrapSource()
  });
  assert.equal(installed.exceptionDetails, undefined);
  const capability = `globalThis[${JSON.stringify(PROTECTED_BROWSER_CAPABILITY_PROPERTY)}]`;

  const call = async (method: string, input?: unknown): Promise<unknown> => {
    const argument = input === undefined ? "" : JSON.stringify(input);
    const result = await cdp.send("Runtime.evaluate", {
      contextId: executionContextId,
      returnByValue: true,
      awaitPromise: true,
      expression: `${capability}[${JSON.stringify(method)}](${argument})`
    });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };

  return Object.freeze({
    call,
    async readAndSeal(authoritativeApplyHost: string) {
      const extracted = await call("extract") as { kind: string; candidateId: number; report: unknown };
      assert.equal(extracted.kind, "OK", JSON.stringify(extracted));
      const { bindings } = await buildExtensionWriterBindings({ report: extracted.report, authoritativeApplyHost });
      assert.equal(
        await call("sealCandidateWriterTargets", { candidateId: extracted.candidateId, bindings }),
        "SEALED"
      );
      const report = applicationFormInspectionReportSchema.parse(extracted.report);
      return {
        candidateId: extracted.candidateId,
        bindings,
        bindingFor(question: string) {
          const matches = bindings.filter((binding) => {
            const { form, section, field } = binding.sourceOrdinal;
            return report.forms[form]?.sections[section]?.fields[field]?.question === question;
          });
          assert.equal(matches.length, 1, `expected one bound field for ${question}`);
          return matches[0];
        }
      };
    },
    async detach() {
      await cdp.detach().catch(() => undefined);
    }
  });
}
