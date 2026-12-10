import { useEffect, useId, useRef, useState } from 'react';
import { Upload, Trash2, Check } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { cn, DEFAULT_BRAND_COLOR } from '@/lib/utils';
import { BRAND_PRESETS, isHex, LOGO_BUCKET, LOGO_MAX_BYTES, LOGO_TYPES, logoUrl, readableOn, themeFromPrimary } from '@/lib/companyBrand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface BrandableCompany {
    id: string;
    name: string;
    brand_primary?: string | null;
    logo_path?: string | null;
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/**
 * Logo and brand colour for one company (set_company_logo / set_company_brand,
 * supabase/migrations/20261210120000_company_branding.sql). Nothing is saved
 * until Save, and the preview shows the result first.
 */
export default function CompanyBrandEditor({ company, onDone }: { company: BrandableCompany; onDone: () => void }) {
    const qc = useQueryClient();
    const fileRef = useRef<HTMLInputElement>(null);
    const hexId = useId();
    const saved = (company.brand_primary ?? DEFAULT_BRAND_COLOR).toUpperCase();

    const [color, setColor] = useState(saved);
    const [hexDraft, setHexDraft] = useState(saved);
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState<string | null>(null);
    const [removeLogo, setRemoveLogo] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // A local preview of the chosen file, released when it changes.
    useEffect(() => {
        if (!file) { setPreview(null); return; }
        const url = URL.createObjectURL(file);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);

    const currentLogo = removeLogo ? null : preview ?? logoUrl(company.logo_path);
    const dirty = color !== saved || !!file || removeLogo;

    const pickColor = (c: string) => { setColor(c.toUpperCase()); setHexDraft(c.toUpperCase()); setError(null); };

    const choose = (e: React.ChangeEvent<HTMLInputElement>) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        if (!(LOGO_TYPES as readonly string[]).includes(f.type)) { setError('Use a PNG, JPG or WebP image.'); return; }
        if (f.size > LOGO_MAX_BYTES) { setError('That image is over 2 MB. Use a smaller one.'); return; }
        setError(null); setRemoveLogo(false); setFile(f);
    };

    const save = useMutation({
        mutationFn: async () => {
            const oldPath = company.logo_path ?? null;
            if (file) {
                // A new name each time, so browsers and the CDN never show the old logo.
                const path = `${company.id}/logo-${Date.now()}.${EXT[file.type] ?? 'png'}`;
                const up = await supabase.storage.from(LOGO_BUCKET).upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
                if (up.error) throw new Error(`The logo didn’t upload: ${up.error.message}`);
                const { error } = await supabase.rpc('set_company_logo', { p_company: company.id, p_path: path });
                if (error) throw new Error(error.message);
            } else if (removeLogo && oldPath) {
                const { error } = await supabase.rpc('set_company_logo', { p_company: company.id, p_path: null });
                if (error) throw new Error(error.message);
            }
            // The old file is no longer used. Tidying it is best effort.
            if ((file || removeLogo) && oldPath) await supabase.storage.from(LOGO_BUCKET).remove([oldPath]);

            if (color !== saved) {
                const t = themeFromPrimary(color);
                const { error } = await supabase.rpc('set_company_brand', { p_company: company.id, p_primary: t.primary, p_secondary: t.secondary, p_accent: t.accent });
                if (error) throw new Error(error.message);
            }
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['companies'] });
            toast.success(`${company.name}’s branding is saved.`);
            onDone();
        },
        onError: (e: Error) => setError(e.message.replace(/^./, c => c.toUpperCase())),
    });

    const onText = readableOn(color);

    return (
        <div className="space-y-5 border-t border-line bg-paper/60 px-6 py-5 dark:border-slate-800 dark:bg-slate-800/30">
            {/* Logo */}
            <div className="flex items-center gap-4">
                <span className="inline-flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[14px] bg-white ring-1 ring-line dark:ring-slate-700">
                    {currentLogo
                        ? <img src={currentLogo} alt={`${company.name} logo`} className="h-full w-full object-contain p-2" />
                        : <span className="flex h-full w-full items-center justify-center text-xl font-bold" style={{ backgroundColor: color, color: onText }} aria-hidden>{company.name.charAt(0).toUpperCase()}</span>}
                </span>
                <div className="min-w-0 space-y-2">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Logo</p>
                    <p className="text-[13px] text-slate-500 dark:text-slate-400">PNG, JPG or WebP, up to 2 MB. A square logo works best.</p>
                    <div className="flex flex-wrap gap-2">
                        <input ref={fileRef} type="file" accept={LOGO_TYPES.join(',')} className="sr-only" onChange={choose} tabIndex={-1} aria-hidden />
                        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => fileRef.current?.click()}>
                            <Upload className="h-4 w-4" aria-hidden />
                            {currentLogo ? 'Replace logo' : 'Upload logo'}
                        </Button>
                        {currentLogo && (
                            <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-slate-600 dark:text-slate-300"
                                onClick={() => { if (file) setFile(null); else setRemoveLogo(true); }}>
                                <Trash2 className="h-4 w-4" aria-hidden />
                                Remove
                            </Button>
                        )}
                    </div>
                </div>
            </div>

            {/* Colour */}
            <fieldset className="space-y-2.5">
                <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">Brand colour</legend>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">Used for this company’s dot, highlights and initials across Commit.</p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Brand colour presets">
                    {BRAND_PRESETS.map(c => {
                        const on = c === color;
                        return (
                            <button key={c} type="button" role="radio" aria-checked={on} aria-label={c} onClick={() => pickColor(c)}
                                className={cn('flex h-8 w-8 items-center justify-center rounded-full ring-offset-2 ring-offset-paper transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:ring-offset-slate-900',
                                    on && 'ring-2 ring-ink dark:ring-slate-100')}
                                style={{ backgroundColor: c }}>
                                {on && <Check className="h-4 w-4" style={{ color: readableOn(c) }} aria-hidden />}
                            </button>
                        );
                    })}
                </div>
                <div className="flex items-center gap-2">
                    <input type="color" value={color} onChange={e => pickColor(e.target.value)} aria-label="Custom colour"
                        className="h-9 w-11 cursor-pointer rounded-md border border-line bg-surface p-1 dark:border-slate-700 dark:bg-slate-900" />
                    <label htmlFor={hexId} className="sr-only">Colour code</label>
                    <Input id={hexId} value={hexDraft} maxLength={7} className="w-28 font-mono uppercase"
                        onChange={e => { const v = e.target.value.trim(); setHexDraft(v); if (isHex(v)) pickColor(v); }} />
                    {color !== DEFAULT_BRAND_COLOR && (
                        <button type="button" onClick={() => pickColor(DEFAULT_BRAND_COLOR)} className="text-[13px] font-medium text-slate-500 underline-offset-2 hover:underline dark:text-slate-400">
                            Reset to default
                        </button>
                    )}
                </div>
            </fieldset>

            {/* Preview */}
            <div className="space-y-2">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Preview</p>
                <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line bg-surface p-3 dark:border-slate-700 dark:bg-slate-900">
                    <span className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-sm font-semibold text-ink dark:border-slate-700 dark:text-slate-100">
                        {currentLogo
                            ? <img src={currentLogo} alt="" className="h-5 w-5 rounded-[4px] bg-white object-contain" />
                            : <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
                        {company.name}
                    </span>
                    <span className="rounded-full border px-2.5 py-0.5 text-xs font-semibold" style={{ color, borderColor: `${color}40`, backgroundColor: `${color}10` }}>{company.name}</span>
                    <span className="rounded-md px-3 py-1.5 text-xs font-semibold" style={{ backgroundColor: color, color: onText }}>Highlight</span>
                </div>
            </div>

            {error && <p role="alert" className="text-sm font-medium text-blocked dark:text-red-300">{error}</p>}

            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>Cancel</Button>
                <Button type="button" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
                    {save.isPending ? 'Saving…' : 'Save branding'}
                </Button>
            </div>
        </div>
    );
}
