import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { ChevronLeft, Star } from 'lucide-react';
import { colorFor, initials } from './api';

export function BackButton({ to = '/', label = 'Retour' }: { to?: string; label?: string }) {
  return (
    <a
      href={`#${to}`}
      aria-label={label}
      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-chip text-[#F2F3F5]"
    >
      <ChevronLeft size={28} aria-hidden="true" />
    </a>
  );
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const variants: Record<Variant, string> = {
  primary: 'bg-accent text-white',
  secondary: 'bg-line text-[#F2F3F5]',
  danger: 'bg-[#2B1D20] text-danger',
  ghost: 'bg-transparent text-soft',
};

export function Button({
  variant = 'secondary',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl text-[17px] font-semibold disabled:opacity-50 ${
        /(^|\s)px-/.test(className) ? '' : 'px-5'
      } ${variants[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function ChannelLogo({ name, logo, size = 48 }: { name: string; logo: string; size?: number }) {
  return (
    <span
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl font-bold text-white"
      style={{ width: size, height: size, background: colorFor(name), fontSize: size / 3.2 }}
    >
      {initials(name)}
      {logo && (
        <img
          src={logo}
          alt=""
          loading="lazy"
          className="absolute inset-0 h-full w-full bg-[#F2F3F5] object-contain p-1"
          onError={(e) => e.currentTarget.remove()}
        />
      )}
    </span>
  );
}

export function Field({
  label,
  ...rest
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-2 text-[15px] font-semibold text-soft">
      {label}
      <input
        className="h-15 rounded-2xl border border-[#2E333B] bg-ink px-4 text-[18px] font-normal text-[#F2F3F5] placeholder:text-[#7C828D] focus:border-accent focus:outline-none"
        {...rest}
      />
    </label>
  );
}

export function Message({ tone = 'error', children }: { tone?: 'error' | 'info' | 'ok'; children: ReactNode }) {
  const color = tone === 'error' ? 'text-danger' : tone === 'ok' ? 'text-ok' : 'text-muted';
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`m-0 text-[16px] ${color}`}>
      {children}
    </p>
  );
}

/** Rangée défilante : la molette de la souris la fait défiler à l'horizontale (PC) */
export const wheelToHorizontal = (e: React.WheelEvent<HTMLElement>) => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
};

/** Bouton favori (étoile) des fiches film et série */
export function FavoriteButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className="flex h-16 items-center gap-3 rounded-2xl bg-line px-6 text-lg font-semibold text-[#F2F3F5]"
    >
      <Star size={24} fill={on ? '#FFD43B' : 'none'} color={on ? '#FFD43B' : 'currentColor'} aria-hidden="true" />
      {on ? 'Dans les favoris' : 'Favori'}
    </button>
  );
}
