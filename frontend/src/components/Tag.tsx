import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
export const Tag = ({ tone, children }: { tone: 'ok' | 'warn'; children: ReactNode }) => (
  <span className={cn('tag inline-block whitespace-nowrap rounded-full border border-current px-2 align-middle text-xs font-semibold', tone === 'ok' ? 'text-success' : 'text-caution')}>{children}</span>);
export const Warn = ({ children }: { children: ReactNode }) => <p className="warn my-3 border-l-3 border-warning pl-2.5 text-sm">{children}</p>;
