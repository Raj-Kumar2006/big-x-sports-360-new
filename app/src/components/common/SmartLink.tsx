import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { sanitizeHref, toInternalRoutePath } from '../../lib/validation';

interface SmartLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'target'> {
  href?: string | null;
  fallback?: string;
  children: ReactNode;
}

/**
 * Navigates internal/same-origin URLs via React Router and external URLs
 * in the same browser tab (without `target="_blank"`) so browser Back always works.
 */
export default function SmartLink({
  href,
  fallback = '#',
  children,
  onClick,
  ...rest
}: SmartLinkProps) {
  const safeHref = sanitizeHref(href, fallback);
  const internalPath = toInternalRoutePath(safeHref);

  if (internalPath) {
    return (
      <Link to={internalPath} onClick={onClick} {...rest}>
        {children}
      </Link>
    );
  }

  return (
    <a
      href={safeHref}
      onClick={(e) => {
        if (safeHref === '#') {
          e.preventDefault();
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
