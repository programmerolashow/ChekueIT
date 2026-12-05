import type { MouseEvent, ReactNode } from 'react';
import { go } from './router';

export function Link({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const external = /^https?:/.test(href) || href.startsWith('/api/') || href.startsWith('/#');
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (external || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    go(href);
  };
  return (
    <a href={href} onClick={onClick} className={className}>
      {children}
    </a>
  );
}
