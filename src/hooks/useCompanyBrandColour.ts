import { useEffect } from 'react';
import { useCompanies } from '@/features/projects/hooks/useProjects';
import { useCompanyStore } from '@/hooks/useCompanyStore';
import { readableOn } from '@/lib/companyBrand';
import { DEFAULT_BRAND_COLOR } from '@/lib/utils';

/**
 * Makes the app's brand colour (Tailwind `brand`, e.g. bg-brand, text-brand,
 * bg-brand/10) follow the selected company's brand colour, set in
 * Settings → Companies. "All companies", or a company without a colour,
 * uses Commit orange.
 */
export function useCompanyBrandColour() {
    const { selectedCompanyId } = useCompanyStore();
    const { data: companies = [] } = useCompanies();

    const company = selectedCompanyId === 'all'
        ? null
        : (companies as { id: string; brand_primary?: string | null }[]).find(c => c.id === selectedCompanyId);
    const hex = company?.brand_primary && /^#[0-9a-f]{6}$/i.test(company.brand_primary) ? company.brand_primary : DEFAULT_BRAND_COLOR;

    useEffect(() => {
        const root = document.documentElement.style;
        root.setProperty('--brand', toRgb(hex));
        root.setProperty('--brand-foreground', toRgb(readableOn(hex)));
    }, [hex]);
}

function toRgb(hex: string): string {
    const n = parseInt(hex.slice(1), 16);
    return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}
