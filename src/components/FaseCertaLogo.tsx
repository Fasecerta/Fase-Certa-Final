import React from 'react';

export const OFFICIAL_LOGO_TRANSPARENT_URL = '/assets/fase_certa_logo_transparent.png';
export const OFFICIAL_LOGO_ORIGINAL_URL = '/assets/aistudio/Code_Generated_Image_c95e5597.png';

interface FaseCertaLogoProps {
  variant?: 'dark' | 'light';
  compact?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  customLogoUrl?: string;
  showSubtitle?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'h-7 w-auto',
  sm: 'h-10 w-auto',
  md: 'h-12 w-auto',
  lg: 'h-16 w-auto',
};

export function FaseCertaLogo({
  variant = 'dark',
  compact = false,
  size,
  customLogoUrl,
  className = '',
}: FaseCertaLogoProps) {
  const resolvedSize = size ?? (compact ? 'sm' : 'lg');
  const src =
    customLogoUrl && customLogoUrl.trim()
      ? customLogoUrl.trim()
      : OFFICIAL_LOGO_TRANSPARENT_URL;

  const imgEl = (
    <img
      src={src}
      alt="Fase Certa Soluções Inteligentes"
      referrerPolicy="no-referrer"
      className={`${SIZE_CLASSES[resolvedSize]} max-w-full object-contain select-none shrink-0`}
    />
  );

  if (variant === 'light' && (!customLogoUrl || !customLogoUrl.trim())) {
    return (
      <div
        className={`inline-flex items-center justify-center rounded-lg bg-[#001432] px-3 py-1.5 shrink-0 ${className}`}
      >
        {imgEl}
      </div>
    );
  }

  return <div className={`inline-flex items-center shrink-0 ${className}`}>{imgEl}</div>;
}
