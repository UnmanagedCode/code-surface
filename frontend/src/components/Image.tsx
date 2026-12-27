import { useState } from 'react';
export const about = {
  description: 'A picture. `src` is an http, https or data URL; for a file, fill the path bound to `src` with `sources`.',
  example: { src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='80'%3E%3Cpath d='M0 70L60 30L120 50L240 8' fill='none' stroke='teal' stroke-width='4'/%3E%3C/svg%3E", alt: 'Load over time', caption: 'Peak at noon' },
};
export const fields = { src: 'text', alt: 'text', caption: 'text' };
export const check = (d: any) => (typeof d.src !== 'string' || !d.src ? '"src" must be a URL. For a file, fill the path bound to "src" with "sources".'
  : /^(https?:|data:image\/|blob:|file\/[a-z0-9-]+\/)/i.test(d.src) ? null : '"src" must be an http, https or data URL. For a file, fill the path bound to "src" with "sources".');
export default function Image({ data }: { data: any }) {
  const [failed, setFailed] = useState<string | null>(null); // the address that failed, so a new one starts clean
  if (failed === data.src) return <p role="note" className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">This picture could not be loaded.</p>;
  return <figure><a href={data.src} target="_blank" rel="noopener noreferrer"><img className="h-auto max-w-full rounded-md" src={data.src} alt={data.alt ?? data.caption ?? ''} onError={() => setFailed(data.src)} /></a>
    {data.caption && <figcaption className="mt-1 text-sm text-muted-foreground">{data.caption}</figcaption>}</figure>;
}
