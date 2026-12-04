'use client';

import { forwardRef, useId, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

const FIELD_CLASS =
  'min-h-[46px] w-full rounded-xl border border-slate-200 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-100 disabled:text-muted';

function FieldError({ id, error }: { id: string; error?: string }) {
  if (!error) return null;
  return (
    <p id={`${id}-error`} className="mt-1 text-xs font-medium text-danger">
      {error}
    </p>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  helper?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, helper, id, className, ...props },
  ref,
) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return (
    <div>
      <label htmlFor={fieldId} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
        {label}
      </label>
      <input
        ref={ref}
        id={fieldId}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${fieldId}-error` : helper ? `${fieldId}-helper` : undefined}
        className={cn(FIELD_CLASS, error && 'border-danger focus:border-danger focus:ring-danger/30', className)}
        {...props}
      />
      {helper && !error && (
        <p id={`${fieldId}-helper`} className="mt-1 text-xs text-muted">
          {helper}
        </p>
      )}
      <FieldError id={fieldId} error={error} />
    </div>
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  error?: string;
  helper?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, helper, id, className, children, ...props },
  ref,
) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return (
    <div>
      <label htmlFor={fieldId} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
        {label}
      </label>
      <select
        ref={ref}
        id={fieldId}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${fieldId}-error` : helper ? `${fieldId}-helper` : undefined}
        className={cn(FIELD_CLASS, error && 'border-danger focus:border-danger focus:ring-danger/30', className)}
        {...props}
      >
        {children}
      </select>
      {helper && !error && (
        <p id={`${fieldId}-helper`} className="mt-1 text-xs text-muted">
          {helper}
        </p>
      )}
      <FieldError id={fieldId} error={error} />
    </div>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
  helper?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, helper, id, className, ...props },
  ref,
) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return (
    <div>
      <label htmlFor={fieldId} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
        {label}
      </label>
      <textarea
        ref={ref}
        id={fieldId}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${fieldId}-error` : helper ? `${fieldId}-helper` : undefined}
        className={cn(FIELD_CLASS, 'min-h-[88px] resize-y', error && 'border-danger', className)}
        {...props}
      />
      {helper && !error && (
        <p id={`${fieldId}-helper`} className="mt-1 text-xs text-muted">
          {helper}
        </p>
      )}
      <FieldError id={fieldId} error={error} />
    </div>
  );
});
