"use server";

import { revalidatePath } from "next/cache";
import { requireApiUser } from "@/server/auth/session";
import { actionError, type ActionResult } from "@/server/errors";
import { createTeamMember } from "@/server/services/team";

export async function createTeamMemberAction(
  input: unknown,
): Promise<ActionResult<{ id: string; email: string }>> {
  try {
    const user = await requireApiUser();
    const member = await createTeamMember(user, input);
    revalidatePath("/team");
    return { ok: true, data: { id: member.id, email: member.email } };
  } catch (error) {
    return actionError(error, "createTeamMemberAction");
  }
}
