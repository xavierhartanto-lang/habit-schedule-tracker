import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
  keepDescriptionOnPhone = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Show the description on phones too, for pages where it carries real rules. */
  keepDescriptionOnPhone?: boolean;
}) {
  return (
    <header className="flex flex-col gap-3 pb-4 pt-0 sm:gap-4 sm:pb-6 sm:pt-2 sm:flex-row lg:pt-5 sm:items-end sm:justify-between">
      <div className="min-w-0 animate-fade-up">
        <h1 className="text-[28px] font-bold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[34px]">{title}</h1>
        {/* On a phone the title is enough; the explainer line costs a screen's worth of space. */}
        {description && <p className={`mt-1 text-[15px] text-ink-2 ${keepDescriptionOnPhone ? "" : "hidden sm:block"}`}>{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
