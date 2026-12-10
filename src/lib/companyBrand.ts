import { supabase } from '@/lib/supabase';

/**
 * Company branding: a logo in the public company-logos bucket and one brand
 * colour, set by admins in Settings → Companies. The other two theme colours
 * (brand_secondary, brand_accent) are worked out from the brand colour, so
 * admins pick one colour and every company still has a full theme.
 * See supabase/migrations/20261210120000_company_branding.sql.
 */

export const LOGO_BUCKET = 'company-logos';
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

/** A small set of brand colours that read well on white and dark surfaces. */
export const BRAND_PRESETS = [
    '#F58220', // Commit orange (the default)
    '#DC2626',
    '#D97706',
    '#16A34A',
    '#0D9488',
    '#0284C7',
    '#2563EB',
    '#4F46E5',
    '#7C3AED',
    '#DB2777',
    '#475569',
    '#0F172A',
] as const;

export function logoUrl(path: string | null | undefined): string | null {
    if (!path) return null;
    return supabase.storage.from(LOGO_BUCKET).getPublicUrl(path).data.publicUrl;
}

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v: string) => HEX.test(v);

function mix(hex: string, toward: number, amount: number): string {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => Math.round(c + (toward - c) * amount));
    return '#' + ch.map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** The full theme from one brand colour: a darker shade and a light tint. */
export function themeFromPrimary(primary: string) {
    const p = primary.toUpperCase();
    return { primary: p, secondary: mix(p, 0, 0.2), accent: mix(p, 255, 0.8) };
}

/** Black or white text, whichever is easier to read on the colour. */
export function readableOn(hex: string): '#FFFFFF' | '#0F172A' {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return lum > 0.4 ? '#0F172A' : '#FFFFFF';
}
