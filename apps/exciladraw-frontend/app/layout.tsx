import type { Metadata, Viewport } from 'next';
import { fontVariables, inter } from '@/lib/fonts';
import { Toaster } from 'sonner';
import './globals.css';

const title = 'Exciladraw — a whiteboard your whole team can draw on';
const description =
  'An open-source, real-time collaborative whiteboard. Shapes, arrows and freehand strokes on an infinite canvas, synced live with everyone in the room.';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: {
    default: title,
    template: '%s · Exciladraw',
  },
  description,
  applicationName: 'Exciladraw',
  openGraph: { title, description, type: 'website', siteName: 'Exciladraw' },
  twitter: { card: 'summary_large_image', title, description },
};

export const viewport: Viewport = {
  // the canvas fills the window, so a pinch-zoom of the page itself would
  // fight the board's own zoom
  themeColor: '#000000',
  colorScheme: 'light dark',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        {/* the start page someone chose (lib/start.ts), before anything is painted.
            it runs only when the site is opened, so links to the front page still work */}
        <script dangerouslySetInnerHTML={{ __html: `(function(){if(location.pathname!=='/')return;try{var to={board:'/draw',diagrams:'/room'}[localStorage.getItem('exciladraw-start')];if(to){document.documentElement.style.visibility='hidden';location.replace(to)}}catch(e){}})()` }} />
        <script dangerouslySetInnerHTML={{ __html: `(function(){var p='dark';try{p=localStorage.getItem('exciladraw-theme')||p}catch(e){}var d=p!=='light'&&(p!=='system'||matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.dataset.theme=d?'dark':'light'})()` }} />
      </head>
      <body className={`${inter.className} bg-ink-950 text-chalk-100`}>{children}<Toaster position="bottom-center" toastOptions={{ style: { background: 'var(--ink-850)', borderColor: 'var(--ink-700)', color: 'var(--chalk-100)', borderRadius: 12, boxShadow: 'var(--panel-shadow)' } }} /></body>
    </html>
  );
}
