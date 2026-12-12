import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'destructive';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  loading?: boolean;
  fullWidthMobile?: boolean;
  children: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  fullWidthMobile = false,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const variantClass =
    variant === 'primary'
      ? 'btn-primary'
      : variant === 'destructive'
        ? 'btn-destructive'
        : 'neu-button';
  const sizeClass = size === 'sm' ? 'btn-sm' : '';
  const mobileClass = fullWidthMobile ? 'mobile-full-width' : '';

  return (
    <button
      type={type}
      disabled={Boolean(disabled) || loading}
      aria-busy={loading || undefined}
      className={`btn ${variantClass} ${sizeClass} ${mobileClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
