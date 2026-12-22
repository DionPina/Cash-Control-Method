import type { ButtonHTMLAttributes, ComponentPropsWithRef, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { useId } from "react";
import { parseNonNegativeAmount } from "@/lib/accounting/format";

const cardTones = {
  paper: "border-[#decfb0] bg-[#fdfaf4]",
  white: "border-slate-200 bg-white",
  blue: "border-sky-200 bg-sky-50",
  navy: "border-[#020b24] bg-[#020b24] text-white",
};

export function SectionCard({
  children,
  className = "",
  tone = "paper",
}: {
  children: ReactNode;
  className?: string;
  tone?: keyof typeof cardTones;
}) {
  return (
    <section className={`rounded-3xl border p-5 shadow-sm md:p-7 ${cardTones[tone]} ${className}`}>
      {children}
    </section>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
      <div>
        {eyebrow && (
          <p className="text-[0.7rem] font-semibold uppercase tracking-[0.2em] text-slate-600">
            {eyebrow}
          </p>
        )}
        <h2 className="mt-1 text-xl font-semibold text-[#020b24] md:text-2xl">{title}</h2>
        {description && (
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-600">
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

export function Field({
  label,
  helper,
  error,
  children,
}: {
  label: string;
  helper?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-[#020b24]">{label}</span>
        {error && <span className="text-xs font-medium text-rose-700">{error}</span>}
      </div>
      {children}
      {helper && <p className="mt-1 text-xs leading-relaxed text-[#7a6a48]">{helper}</p>}
    </label>
  );
}

export const inputClass =
  "w-full rounded-xl border border-[#d9cdb7] bg-white px-3 py-2.5 text-base text-[#020b24] outline-none transition focus:border-sky-600 focus:ring-2 focus:ring-sky-200 disabled:cursor-not-allowed disabled:bg-slate-100 md:text-sm";

export function TextInput(props: ComponentPropsWithRef<"input">) {
  return <input {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

export function MoneyTextInput({ id, value, onChange, placeholder = "0.00" }: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const errorId = useId();
  const invalid = parseNonNegativeAmount(value) === null;
  return <>
    <TextInput id={id} inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder} aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined} />
    {invalid && <span id={errorId} className="mt-1 block text-xs text-rose-700">Enter a nonnegative amount with up to two decimal places.</span>}
  </>;
}

export function SelectInput(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

export function PrimaryButton({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center rounded-full bg-[#020b24] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0b1b43] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    />
  );
}

export function SecondaryButton({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    />
  );
}

export function DangerButton({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center rounded-full border border-rose-300 bg-white px-4 py-2 text-sm font-medium text-rose-700 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    />
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[#c9ad7f] bg-white/60 px-5 py-8 text-center">
      <p className="font-semibold text-[#020b24]">{title}</p>
      <p className="mx-auto mt-1 max-w-xl text-sm text-slate-600">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatusPill({ status }: { status: "posted" | "pending" }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${status === "posted" ? "bg-emerald-50 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
      {status === "posted" ? "Posted" : "Pending"}
    </span>
  );
}
