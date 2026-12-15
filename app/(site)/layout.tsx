import type { Viewport } from 'next';
import '../ui/ui.css';
import './site.css';
import { AUTHOR, PAGES } from '../site';

// reading pages can be zoomed (the game itself cannot)
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 5, userScalable: true, themeColor: '#0d0f12' };

const links = (top: boolean) => PAGES.filter((p) => p.top || !top).map((p) => <a key={p.path} href={p.path} lang={p.path === '/hi' ? 'hi' : undefined}>{p.label}</a>);

// plain links on purpose: opening the game must be a full page load
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="site">
      <header className="si-head">
        <a href="/" className="si-brand">DELHI <span>OVERDRIVE</span></a>
        <nav aria-label="Pages">{links(true)}</nav>
      </header>
      {children}
      <footer className="si-foot">
        <nav aria-label="All pages">{links(false)}</nav>
        <p>Developed by <a href={AUTHOR.url}>{AUTHOR.name}</a></p>
        <p>Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="/assets/CREDITS.txt">Model and texture credits</a></p>
        <p>A work of fiction. Not connected with any government body, police force or company.</p>
      </footer>
    </div>
  );
}
