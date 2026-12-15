import type { Metadata } from 'next';
import Admin from './Admin';

export const metadata: Metadata = { title: 'Admin · Delhi Overdrive', robots: { index: false, follow: false } };

// the page itself holds no data: everything comes from /api/admin/*, which asks for the login cookie
export default function Page() {
  return <Admin />;
}
