import { schema, type Transaction } from '@lifebook/db';
import type { UserCipher } from '@lifebook/crypto';
import {
  AppError,
  type AskScopeInput,
  type CitationRef,
  type ConversationResponse,
} from '@lifebook/shared';
import { asc, desc, eq } from 'drizzle-orm';
import type { Turn } from './follow-up';
import { CONVERSATION_FIELDS, MESSAGE_FIELDS } from './ask-fields';

const { conversations, messages } = schema;

const TITLE_CHARS = 80;
const notFound = () => new AppError('NOT_FOUND', 'Conversation not found');

export async function loadConversation(
  tx: Transaction,
  id: string,
): Promise<{ id: string; scope: AskScopeInput }> {
  const [row] = await tx
    .select({ id: conversations.id, scope: conversations.scope })
    .from(conversations)
    .where(eq(conversations.id, id));
  if (!row) throw notFound();
  return row;
}

/**
 * The last `count` question-and-answer pairs of a conversation, oldest first, decrypted: what a
 * follow-up question may refer to.
 */
export async function recentTurns(
  tx: Transaction,
  cipher: UserCipher,
  conversationId: string,
  count = 2,
): Promise<Turn[]> {
  const rows = await tx
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(desc(messages.createdAt))
    .limit(count * 2);
  const ordered = rows.reverse();
  const turns: Turn[] = [];
  for (let i = 0; i + 1 < ordered.length; i += 1) {
    const [asked, answered] = [ordered[i], ordered[i + 1]];
    if (asked?.role !== 'user' || answered?.role !== 'assistant') continue;
    turns.push({
      question: cipher.decrypt(
        MESSAGE_FIELDS.content,
        asked.id,
        asked.contentEnc,
        asked.keyVersion,
      ),
      answer: cipher.decrypt(
        MESSAGE_FIELDS.content,
        answered.id,
        answered.contentEnc,
        answered.keyVersion,
      ),
      citations: answered.citations.map((c) => ({ ...c, startSec: c.startSec ?? null })),
    });
    i += 1;
  }
  return turns;
}

/** Starts a conversation titled after its first question. */
export async function createConversation(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  question: string,
  scope: AskScopeInput,
): Promise<string> {
  const id = crypto.randomUUID();
  const title = question.length > TITLE_CHARS ? `${question.slice(0, TITLE_CHARS - 1)}…` : question;
  await tx.insert(conversations).values({
    id,
    userId,
    titleEnc: cipher.encrypt(CONVERSATION_FIELDS.title, id, title),
    // Only the keys that are set: the column is JSON and its type has no undefined values.
    scope: {
      ...(scope.diaryIds && { diaryIds: scope.diaryIds }),
      ...(scope.from && { from: scope.from }),
      ...(scope.to && { to: scope.to }),
    },
    keyVersion: cipher.keyVersion,
  });
  return id;
}

/** Stores a question and its answer, both encrypted; citations hold references only. */
export async function recordExchange(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  conversationId: string,
  question: string,
  answer: { text: string; citations: CitationRef[] },
): Promise<string> {
  const questionId = crypto.randomUUID();
  const answerId = crypto.randomUUID();
  const asked = new Date();
  await tx.insert(messages).values([
    {
      id: questionId,
      conversationId,
      userId,
      role: 'user',
      contentEnc: cipher.encrypt(MESSAGE_FIELDS.content, questionId, question),
      keyVersion: cipher.keyVersion,
      createdAt: asked,
    },
    {
      id: answerId,
      conversationId,
      userId,
      role: 'assistant',
      contentEnc: cipher.encrypt(MESSAGE_FIELDS.content, answerId, answer.text),
      citations: answer.citations.map((c) => ({
        n: c.n,
        entryId: c.entryId,
        diaryId: c.diaryId,
        entryDate: c.entryDate,
        ...(c.startSec !== null && { startSec: c.startSec }),
      })),
      keyVersion: cipher.keyVersion,
      // After the question, so history sorts question-then-answer.
      createdAt: new Date(asked.getTime() + 1),
    },
  ]);
  await tx
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));
  return answerId;
}

export async function listConversations(tx: Transaction, cipher: UserCipher) {
  const rows = await tx
    .select()
    .from(conversations)
    .orderBy(desc(conversations.updatedAt))
    .limit(100);
  return {
    conversations: rows.map((row) => ({
      id: row.id,
      title: cipher.decryptNullable(
        CONVERSATION_FIELDS.title,
        row.id,
        row.titleEnc,
        row.keyVersion,
      ),
      scope: row.scope,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

export async function getConversation(
  tx: Transaction,
  cipher: UserCipher,
  id: string,
): Promise<ConversationResponse> {
  const [row] = await tx.select().from(conversations).where(eq(conversations.id, id));
  if (!row) throw notFound();
  const history = await tx
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.createdAt));
  return {
    id: row.id,
    title: cipher.decryptNullable(CONVERSATION_FIELDS.title, row.id, row.titleEnc, row.keyVersion),
    scope: row.scope,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    messages: history.map((m) => ({
      id: m.id,
      role: m.role,
      content: cipher.decrypt(MESSAGE_FIELDS.content, m.id, m.contentEnc, m.keyVersion),
      citations: m.citations.map((c) => ({ ...c, startSec: c.startSec ?? null })),
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

export async function deleteConversation(tx: Transaction, id: string): Promise<void> {
  const deleted = await tx
    .delete(conversations)
    .where(eq(conversations.id, id))
    .returning({ id: conversations.id });
  if (deleted.length === 0) throw notFound();
}
