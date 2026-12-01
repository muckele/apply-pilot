import { PublicApiError } from "@/lib/api-errors";

export const EXTENSION_RUN_SELECT = {
  id: true,
  state: true,
  stateVersion: true,
  applyUrlSnapshot: true,
  applyHost: true,
  currentFormInspectionVersion: true,
  currentAnswerPacketVersion: true,
  jobPosting: { select: { title: true, company: true } }
} as const;

export type ExtensionRunRow = {
  id: string;
  state: string;
  stateVersion: number;
  applyUrlSnapshot: string;
  applyHost: string | null;
  currentFormInspectionVersion: number;
  currentAnswerPacketVersion: number;
  jobPosting: { title: string; company: string };
};

export type ExtensionRunPrisma = {
  applicationRun: {
    findFirst(args: {
      where: { id: string; userId: string };
      select: typeof EXTENSION_RUN_SELECT;
    }): Promise<ExtensionRunRow | null>;
  };
};

export function runNotFound(): PublicApiError {
  return new PublicApiError("This application run was not found.", 404, { code: "RUN_NOT_FOUND" });
}

// Owner-scoped: the where clause carries the caller's own userId, so another user's run is
// indistinguishable from a missing one.
export async function findOwnedExtensionRun(
  prismaClient: ExtensionRunPrisma,
  userId: string,
  runId: string
): Promise<ExtensionRunRow> {
  const run = await prismaClient.applicationRun.findFirst({
    where: { id: runId, userId },
    select: EXTENSION_RUN_SELECT
  });
  if (!run) throw runNotFound();
  return run;
}
