import { useState } from 'react';
import { cn, getCompanyTheme } from '@/lib/utils';
import { logoUrl, readableOn } from '@/lib/companyBrand';

/**
 * A company's logo, or its initial on the brand colour when it has no logo
 * (or the image fails to load). Square with rounded corners, on white, so
 * logos with transparent backgrounds read in light and dark mode.
 */
const SIZES = {
    xs: 'h-5 w-5 rounded-[5px] text-[10px]',
    sm: 'h-7 w-7 rounded-[7px] text-xs',
    md: 'h-10 w-10 rounded-[10px] text-sm',
    lg: 'h-16 w-16 rounded-[14px] text-xl',
} as const;

export function CompanyMark({ name, logoPath, color, size = 'sm', className }: {
    name: string;
    logoPath?: string | null;
    /** Overrides the saved brand colour, e.g. for a live preview. */
    color?: string;
    size?: keyof typeof SIZES;
    className?: string;
}) {
    const url = logoUrl(logoPath);
    const [failed, setFailed] = useState<string | null>(null);
    const bg = color ?? getCompanyTheme(name).primary;

    if (url && failed !== url) {
        return (
            <span className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden bg-white ring-1 ring-line dark:ring-slate-700', SIZES[size], className)}>
                <img src={url} alt="" className="h-full w-full object-contain p-[12%]" onError={() => setFailed(url)} />
            </span>
        );
    }
    return (
        <span
            className={cn('inline-flex shrink-0 items-center justify-center font-bold', SIZES[size], className)}
            style={{ backgroundColor: bg, color: readableOn(bg) }}
            aria-hidden
        >
            {name.trim().charAt(0).toUpperCase() || '?'}
        </span>
    );
}
