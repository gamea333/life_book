import { useSession } from '../auth/use-session';

/** Whether the signed-in user is a guest of the demo rather than an account holder. */
export function useIsGuest(): boolean {
  const { session } = useSession();
  return session.status === 'authenticated' && session.user.demoExpiresAt !== null;
}
