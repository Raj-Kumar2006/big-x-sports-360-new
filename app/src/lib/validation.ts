// Shared Frontend Input Validation & XSS/Redirect Sanitization Helpers

const SAFE_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const SAFE_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Prevents `javascript:`, `data:`, `vbscript:`, and malformed schemes in href / window.open links.
 * Allows relative routes (`/sports/cricket`, `#anchor`) and `http:` / `https:` URLs only.
 */
export function sanitizeHref(rawUrl?: string | null, fallback = '#'): string {
  const val = (rawUrl || '').trim();
  if (!val) return fallback;
  if (val.startsWith('/') && !val.startsWith('//')) return val;
  if (val.startsWith('#')) return val;

  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Reject non-URL arbitrary schemes
  }
  return fallback;
}

/**
 * Resolves relative routes (`/sports/ipl`) or same-origin absolute URLs
 * into an app-relative path for React Router navigation; returns `null` for external origins.
 */
export function toInternalRoutePath(rawUrl?: string | null): string | null {
  const safe = sanitizeHref(rawUrl, '');
  if (!safe || safe === '#') return null;
  if (safe.startsWith('/') && !safe.startsWith('//')) return safe;

  if (typeof window !== 'undefined') {
    try {
      const parsed = new URL(safe);
      if (parsed.origin === window.location.origin) {
        return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function isValidRedirectOrHttpUrl(rawUrl?: string | null): boolean {
  const val = (rawUrl || '').trim();
  if (!val) return false;
  if (val.startsWith('/') && !val.startsWith('//')) return true;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeText(value?: string | null, maxLength = 500): string {
  if (!value) return '';
  return value.replace(/[<>]/g, '').trim().slice(0, maxLength);
}

export function isValidEmail(email?: string | null): boolean {
  const clean = (email || '').trim();
  return clean.length >= 5 && clean.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/**
 * Validates raster image uploads before sending to Supabase Storage.
 * Rejects SVG (XSS risk), oversized files (>5MB), and mismatched extensions.
 */
export function validateImageUpload(file: File): { valid: true } | { valid: false; error: string } {
  if (!file) {
    return { valid: false, error: 'No image file selected.' };
  }
  if (!SAFE_IMAGE_MIME_TYPES.has(file.type)) {
    return {
      valid: false,
      error: 'Unsupported image format. Please upload a JPG, PNG, WebP, or GIF image.',
    };
  }
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!SAFE_IMAGE_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: 'Invalid image file extension.',
    };
  }
  if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    return {
      valid: false,
      error: 'Image size must be under 5 MB.',
    };
  }
  return { valid: true };
}
