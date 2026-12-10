import React from 'react';

export const PageSkeleton: React.FC = () => (
  <div
    role="status"
    aria-live="polite"
    aria-busy="true"
    aria-label="Loading content"
    className="space-y-6 animate-pulse"
  >
    <div className="h-8 w-56 bg-border-strong/70 rounded-xl" />
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-32 findora-card p-5 space-y-3">
          <div className="h-3.5 w-24 bg-border rounded-md" />
          <div className="h-7 w-16 bg-border rounded-md" />
          <div className="h-3 w-32 bg-canvas rounded-md" />
        </div>
      ))}
    </div>
    <div className="h-64 findora-card p-6 space-y-4">
      <div className="h-4 w-44 bg-border rounded-md" />
      <div className="h-12 w-full bg-canvas rounded-xl" />
      <div className="h-12 w-full bg-canvas rounded-xl" />
      <div className="h-12 w-full bg-canvas rounded-xl" />
    </div>
  </div>
);

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  headingLevel?: 'h2' | 'h3' | 'h4';
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  headingLevel = 'h2',
}) => {
  const HeadingTag = headingLevel;
  return (
    <div className="findora-card p-10 text-center flex flex-col items-center">
      <div
        aria-hidden="true"
        className="w-12 h-12 rounded-2xl bg-surface-teal border border-teal/25 flex items-center justify-center text-teal-ink mb-4"
      >
        {icon}
      </div>
      <HeadingTag className="text-base font-semibold text-ink mb-2">{title}</HeadingTag>
      <p className="text-sm text-muted max-w-md leading-relaxed mb-6">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal hover:bg-teal-hover text-ink font-semibold text-sm transition-colors shadow-xs whitespace-nowrap"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
};
