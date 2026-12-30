import type { ReactNode } from "react";

export function Page({
  title,
  subtitle,
  actions,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="h-full overflow-y-auto [scrollbar-gutter:stable]">
      <div className="animate-page mx-auto max-w-[1280px] px-10 pt-7 pb-12">
        <header className="mb-6 flex items-end justify-between gap-6">
          <div className="min-w-0">
            <h1 className="font-display text-[28px] leading-9 font-semibold tracking-[-0.01em]">{title}</h1>
            {subtitle && <div className="mt-1 text-[14px] text-fg2">{subtitle}</div>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
        {children}
      </div>
    </div>
  );
}
