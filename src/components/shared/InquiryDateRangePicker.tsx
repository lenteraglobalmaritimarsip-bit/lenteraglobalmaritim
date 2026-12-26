import React from 'react';

export interface InquiryDateRange {
  from: string;
  to: string;
}

interface InquiryDateRangePickerProps {
  value: InquiryDateRange;
  onChange: (value: InquiryDateRange) => void;
  className?: string;
  variant?: 'dark' | 'light';
}

export const InquiryDateRangePicker: React.FC<InquiryDateRangePickerProps> = ({
  value,
  onChange,
  className = '',
  variant = 'dark',
}) => {
  const labelClassName = variant === 'dark' ? 'text-[10px] font-semibold text-slate-400' : 'text-[10px] font-semibold text-slate-500';
  const dateInputClassName = variant === 'dark'
    ? 'rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-cyan-500'
    : 'rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-400';

  return (
    <div className={`flex flex-wrap items-end gap-2 ${className}`}>
      <label className="flex flex-col gap-1">
        <span className={labelClassName}>Dari</span>
        <input
          type="date"
          value={value.from}
          max={value.to || undefined}
          onChange={(event) => onChange({ ...value, from: event.target.value })}
          aria-label="Rentang tanggal inquiry"
          className={dateInputClassName}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className={labelClassName}>Sampai</span>
        <input
          type="date"
          value={value.to}
          min={value.from || undefined}
          onChange={(event) => onChange({ ...value, to: event.target.value })}
          aria-label="Rentang tanggal inquiry sampai"
          className={dateInputClassName}
        />
      </label>
      {(value.from || value.to) && (
        <button
          type="button"
          onClick={() => onChange({ from: '', to: '' })}
          className={variant === 'dark'
            ? 'rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800'
            : 'rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100'}
          aria-label="Hapus rentang tanggal inquiry"
          title="Hapus rentang tanggal"
        >
          Hapus
        </button>
      )}
    </div>
  );
};
