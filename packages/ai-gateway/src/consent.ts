import { schema, withUser, type Database } from '@lifebook/db';
import { and, eq } from 'drizzle-orm';

export interface AiPermission {
  /** The user agreed to send diary text to third-party AI providers. */
  userConsent: boolean;
  /** The diary has AI switched on (always true when no diary is involved). */
  diaryEnabled: boolean;
}

/** Looks up whether cloud AI may be used for this user (and diary). */
export type ConsentResolver = (userId: string, diaryId?: string) => Promise<AiPermission>;

export function databaseConsent(db: Database): ConsentResolver {
  return (userId, diaryId) =>
    withUser(db, userId, async (tx) => {
      const [user] = await tx
        .select({ aiConsent: schema.users.aiConsent })
        .from(schema.users)
        .where(eq(schema.users.id, userId));
      let diaryEnabled = true;
      if (diaryId) {
        const [diary] = await tx
          .select({ aiEnabled: schema.diaries.aiEnabled })
          .from(schema.diaries)
          .where(and(eq(schema.diaries.id, diaryId), eq(schema.diaries.userId, userId)));
        diaryEnabled = diary?.aiEnabled ?? false;
      }
      return { userConsent: user?.aiConsent ?? false, diaryEnabled };
    });
}
