import { redirect } from 'next/navigation';

/** The landing page arrives in Phase 4; until then the app is the front door. */
export default function HomePage() {
  redirect('/diaries');
}
