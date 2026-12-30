import clsx from "clsx";
import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import {
  CheckmarkCircle20Filled,
  ChevronDown12Regular,
  Dismiss16Regular,
  ErrorCircle20Filled,
  Info20Regular,
  Warning20Regular,
} from "@fluentui/react-icons";
import type { Tone } from "../lib/machine";

/* ------------------------------------------------------------------ Button */

type ButtonVariant = "standard" | "accent" | "subtle" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "standard", size = "md", icon, className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      {...rest}
      className={clsx(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-[4px] font-normal whitespace-nowrap",
        "transition-[background-color,color,border-color] duration-100 outline-none focus-visible:outline-2 focus-visible:outline-fg",
        "disabled:pointer-events-none",
        size === "md" ? "h-8 px-3 text-[14px]" : "h-7 px-2.5 text-[13px]",
        !children && (size === "md" ? "w-8 px-0" : "w-7 px-0"),
        variant === "standard" &&
          "border border-control-stroke border-b-control-stroke-bottom bg-control text-fg hover:bg-control-hover active:bg-control-pressed active:text-fg2 active:border-b-control-stroke disabled:text-fg-disabled",
        variant === "accent" &&
          "border border-white/10 border-b-black/30 bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-pressed active:border-b-white/10 disabled:bg-fg-disabled disabled:border-transparent",
        variant === "subtle" &&
          "border border-transparent bg-transparent text-fg hover:bg-subtle-hover active:bg-subtle-pressed active:text-fg2 disabled:text-fg-disabled",
        variant === "danger" &&
          "border border-control-stroke border-b-control-stroke-bottom bg-control text-critical hover:bg-critical-bg active:opacity-80 disabled:text-fg-disabled",
        className,
      )}
    >
      {icon && <span className="flex size-5 items-center justify-center [&>svg]:size-[18px]">{icon}</span>}
      {children}
    </button>
  );
});

/* ------------------------------------------------------------------ Tooltip */

export function Tooltip({ label, children, side = "bottom" }: { label: string; children: ReactNode; side?: "bottom" | "top" }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const show = () => {
    timer.current = window.setTimeout(() => {
      const r = ref.current?.getBoundingClientRect();
      if (r) setPos({ x: r.left + r.width / 2, y: side === "bottom" ? r.bottom + 6 : r.top - 6 });
    }, 450);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setPos(null);
  };

  return (
    <span ref={ref} className="inline-flex" onMouseEnter={show} onMouseLeave={hide} onMouseDown={hide}>
      {children}
      {pos &&
        createPortal(
          <div
            className="animate-pop pointer-events-none fixed z-[100] max-w-xs rounded-[4px] border border-flyout-stroke bg-flyout px-2 py-[5px] text-[12px] leading-4 text-fg shadow-flyout backdrop-blur-xl"
            style={{
              left: pos.x,
              top: pos.y,
              transform: `translate(-50%, ${side === "bottom" ? "0" : "-100%"})`,
            }}
          >
            {label}
          </div>,
          document.body,
        )}
    </span>
  );
}

export function IconButton({
  label,
  icon,
  variant = "subtle",
  ...rest
}: { label: string; icon: ReactNode; variant?: ButtonVariant; size?: "md" | "sm" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Tooltip label={label}>
      <Button aria-label={label} variant={variant} icon={icon} {...rest} />
    </Tooltip>
  );
}

/* ------------------------------------------------------------ ProgressRing */

export function ProgressRing({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={clsx("shrink-0 text-accent", className)}
      style={{ animation: "ring-spin 2s linear infinite" }}
    >
      <circle
        cx="8"
        cy="8"
        r="6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        style={{ animation: "ring-dash 1.5s ease-in-out infinite", transformOrigin: "center" }}
      />
    </svg>
  );
}

export function ProgressBar({ value, tone = "accent" }: { value: number; tone?: "accent" | "caution" | "critical" }) {
  return (
    <div className="relative h-1 w-full overflow-hidden rounded-full bg-control-stroke-bottom">
      <div
        className={clsx(
          "absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-fluent",
          tone === "accent" && "bg-accent",
          tone === "caution" && "bg-caution",
          tone === "critical" && "bg-critical",
        )}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

/* ------------------------------------------------------------ Status bits */

const TONE_DOT: Record<Tone, string> = {
  success: "bg-success",
  neutral: "bg-neutral",
  caution: "bg-caution",
  critical: "bg-critical",
  accent: "bg-accent",
  ghost: "border border-fg3 bg-transparent",
};

export function StatusDot({ tone, pulse, className }: { tone: Tone; pulse?: boolean; className?: string }) {
  return (
    <span
      className={clsx("inline-block size-2 shrink-0 rounded-full", TONE_DOT[tone], className)}
      style={pulse && tone === "success" ? { animation: "pulse-dot 2.4s ease-in-out infinite" } : undefined}
    />
  );
}

export function StatusBadge({ tone, label, busy }: { tone: Tone; label: string; busy?: boolean }) {
  return (
    <span
      className={clsx(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-semibold",
        tone === "success" && "border-transparent bg-success-bg text-success",
        tone === "caution" && "border-transparent bg-caution-bg text-caution",
        tone === "critical" && "border-transparent bg-critical-bg text-critical",
        tone === "accent" && "border-transparent bg-accent-soft text-accent-text",
        (tone === "neutral" || tone === "ghost") && "border-card-stroke bg-card-secondary text-fg2",
      )}
    >
      {busy ? <ProgressRing size={12} className="text-current" /> : <StatusDot tone={tone} />}
      {label}
    </span>
  );
}

/* ------------------------------------------------------------------ Cards */

export function Card({
  className,
  children,
  interactive,
  ...rest
}: { className?: string; children: ReactNode; interactive?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={clsx(
        "rounded-lg border border-card-stroke bg-card shadow-card",
        interactive && "transition-colors duration-100 hover:bg-card-hover",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Windows 11 Settings-style row: icon, title + description, trailing content. */
export function SettingsRow({
  icon,
  title,
  description,
  children,
  onClick,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <div
      onClick={onClick}
      className={clsx(
        "flex min-h-[64px] items-center gap-4 px-4 py-3",
        onClick && "transition-colors duration-100 hover:bg-card-hover active:bg-card-secondary",
        className,
      )}
    >
      {icon && <span className="flex size-5 shrink-0 items-center justify-center text-fg [&>svg]:size-5">{icon}</span>}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] leading-5 text-fg">{title}</div>
        {description && <div className="truncate text-[12px] leading-4 text-fg2">{description}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2 text-fg2">{children}</div>}
    </div>
  );
}

export function SettingsGroup({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Card className={clsx("overflow-hidden [&>*+*]:border-t [&>*+*]:border-divider", className)}>{children}</Card>
  );
}

export function SectionTitle({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="mt-7 mb-2 flex items-center justify-between">
      <h2 className="text-[14px] leading-5 font-semibold text-fg">{children}</h2>
      {trailing}
    </div>
  );
}

/* ------------------------------------------------------------------ Inputs */

export const TextField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { leading?: ReactNode }>(
  function TextField({ className, leading, ...rest }, ref) {
    return (
      <div
        className={clsx(
          "group relative flex h-8 items-center gap-2 rounded-[4px] border border-control-stroke border-b-control-stroke-bottom bg-control-input px-2.5",
          "focus-within:border-b-transparent focus-within:bg-control-input-focus hover:bg-control-hover focus-within:hover:bg-control-input-focus",
          className,
        )}
      >
        {leading && <span className="flex text-fg2 [&>svg]:size-4">{leading}</span>}
        <input
          ref={ref}
          {...rest}
          className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg2"
        />
        <span className="pointer-events-none absolute inset-x-[-1px] bottom-[-1px] h-[2px] scale-x-0 rounded-b-[4px] bg-accent transition-transform duration-150 group-focus-within:scale-x-100" />
      </div>
    );
  },
);

export function TextArea({ className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...rest}
      className={clsx(
        "w-full resize-y rounded-[4px] border border-control-stroke border-b-control-stroke-bottom bg-control-input px-2.5 py-1.5 font-mono text-[13px] text-fg outline-none",
        "focus:border-b-accent focus:bg-control-input-focus placeholder:text-fg2",
        className,
      )}
    />
  );
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={clsx("relative inline-flex", className)}>
      <select
        {...rest}
        className="h-8 w-full appearance-none rounded-[4px] border border-control-stroke border-b-control-stroke-bottom bg-control pr-8 pl-2.5 text-[14px] text-fg outline-none hover:bg-control-hover focus-visible:outline-2 focus-visible:outline-fg"
      >
        {children}
      </select>
      <ChevronDown12Regular className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-fg2" />
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="group inline-flex items-center gap-3 text-[14px] text-fg outline-none"
    >
      {label && <span className="text-fg2">{label}</span>}
      <span
        className={clsx(
          "relative inline-flex h-5 w-10 items-center rounded-full border transition-colors duration-150",
          checked
            ? "border-transparent bg-accent group-hover:bg-accent-hover"
            : "border-fg2 bg-control-input group-hover:bg-subtle-hover",
        )}
      >
        <span
          className={clsx(
            "absolute size-3 rounded-full transition-all duration-150 ease-fluent group-active:w-4",
            checked ? "left-[23px] bg-on-accent group-active:left-[19px]" : "left-[3px] bg-fg2",
          )}
        />
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------- Menu */

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
}

export function Menu({ trigger, items }: { trigger: (open: () => void, active: boolean) => ReactNode; items: MenuItem[] }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  const open = () => {
    const r = anchor.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
  };

  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof MouseEvent && menu.current?.contains(e.target as Node)) return;
      setPos(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
      window.removeEventListener("blur", close);
    };
  }, [pos]);

  // Keep the flyout inside the window.
  useLayoutEffect(() => {
    if (!pos || !menu.current) return;
    const r = menu.current.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8) {
      const a = anchor.current?.getBoundingClientRect();
      if (a) setPos({ ...pos, top: Math.max(8, a.top - r.height - 4) });
    }
  }, [pos]);

  return (
    <span ref={anchor} className="inline-flex">
      {trigger(open, !!pos)}
      {pos &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            className="animate-flyout fixed z-[90] min-w-[220px] rounded-lg border border-flyout-stroke bg-flyout p-1 shadow-flyout backdrop-blur-2xl"
            style={{ top: pos.top, right: pos.right }}
          >
            {items.map((item, i) => (
              <div key={i}>
                {item.separatorBefore && <div className="my-1 h-px bg-divider" />}
                <button
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setPos(null);
                    item.onClick();
                  }}
                  className={clsx(
                    "flex h-8 w-full items-center gap-3 rounded-[4px] px-3 text-left text-[14px] outline-none",
                    "hover:bg-subtle-hover active:bg-subtle-pressed disabled:text-fg-disabled disabled:hover:bg-transparent",
                    item.danger ? "text-critical" : "text-fg",
                  )}
                >
                  <span className="flex size-4 items-center justify-center [&>svg]:size-4">{item.icon}</span>
                  {item.label}
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </span>
  );
}

/* ------------------------------------------------------------------ Dialog */

export function Dialog({
  open,
  title,
  children,
  primary,
  secondary,
  onClose,
  width = 460,
  busy,
  closeLabel = "Cancel",
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  primary?: { label: string; onClick: () => void; danger?: boolean; disabled?: boolean };
  secondary?: { label: string; onClick: () => void };
  onClose: () => void;
  width?: number;
  busy?: boolean;
  closeLabel?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, busy]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-smoke" onMouseDown={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal
        className="animate-pop flex max-h-[calc(100vh-48px)] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-lg border border-flyout-stroke bg-solid shadow-dialog"
        style={{ width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="min-h-0 overflow-y-auto bg-layer p-6">
          <h2 className="mb-3 font-display text-[20px] leading-7 font-semibold">{title}</h2>
          <div className="text-[14px] leading-5 text-fg">{children}</div>
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-divider bg-solid p-6 py-5">
          {primary && (
            <Button
              variant={primary.danger ? "danger" : "accent"}
              className={clsx("min-w-[120px]", primary.danger && "!bg-critical !text-white hover:!opacity-90")}
              onClick={primary.onClick}
              disabled={busy || primary.disabled}
              autoFocus
              icon={busy ? <ProgressRing size={14} className="text-current" /> : undefined}
            >
              {primary.label}
            </Button>
          )}
          {secondary && (
            <Button className="min-w-[120px]" onClick={secondary.onClick} disabled={busy}>
              {secondary.label}
            </Button>
          )}
          <Button className="min-w-[120px]" onClick={onClose} disabled={busy} autoFocus={!primary}>
            {closeLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------------------------------------------------------------- Checkbox */

export function Checkbox({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
}) {
  return (
    <button
      role="checkbox"
      aria-checked={checked}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className="group inline-flex items-start gap-3 text-left text-[14px] text-fg outline-none focus-visible:outline-2 focus-visible:outline-fg"
    >
      <span
        className={clsx(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[4px] border transition-colors duration-100",
          checked
            ? "border-transparent bg-accent text-on-accent group-hover:bg-accent-hover"
            : "border-fg2 bg-control-input group-hover:bg-subtle-hover",
        )}
      >
        {checked && (
          <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M2.5 6.5 5 9l4.5-5.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
      {(label || description) && (
        <span className="min-w-0">
          {label && <span className="block leading-6">{label}</span>}
          {description && <span className="block text-[12px] leading-4 text-fg2">{description}</span>}
        </span>
      )}
    </button>
  );
}

/* ---------------------------------------------------------------- Kbd hint */

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 items-center rounded-[4px] border border-control-stroke border-b-control-stroke-bottom bg-control px-1.5 font-sans text-[11px] text-fg2">
      {children}
    </kbd>
  );
}

/* ----------------------------------------------------------------- InfoBar */

export function InfoBar({
  tone = "info",
  title,
  children,
  actions,
  onClose,
}: {
  tone?: "info" | "success" | "caution" | "critical";
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  onClose?: () => void;
}) {
  const icon =
    tone === "success" ? (
      <CheckmarkCircle20Filled className="text-success" />
    ) : tone === "critical" ? (
      <ErrorCircle20Filled className="text-critical" />
    ) : tone === "caution" ? (
      <Warning20Regular className="text-caution" />
    ) : (
      <Info20Regular className="text-accent" />
    );
  return (
    <div
      className={clsx(
        "animate-page flex min-h-12 items-center gap-3 rounded-lg border border-card-stroke px-4 py-2.5",
        tone === "info" && "bg-card-secondary",
        tone === "success" && "bg-success-bg",
        tone === "caution" && "bg-caution-bg",
        tone === "critical" && "bg-critical-bg",
      )}
    >
      <span className="flex shrink-0">{icon}</span>
      <div className="min-w-0 flex-1 text-[14px]">
        <span className="font-semibold">{title}</span>
        {children && <span className="ml-2 text-fg">{children}</span>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      {onClose && <IconButton label="Close" icon={<Dismiss16Regular />} size="sm" onClick={onClose} />}
    </div>
  );
}

/* --------------------------------------------------------------- Sparkline */

export function Sparkline({ values, max = 100, height = 40, className }: { values: number[]; max?: number; height?: number; className?: string }) {
  max = max > 0 ? max : 1;
  const gid = useRef(`spark-${Math.random().toString(36).slice(2)}`).current;
  const n = 40;
  const pts = values.slice(-n);
  if (pts.length < 2) return <div style={{ height }} className={className} />;
  const w = 100;
  const step = w / (n - 1);
  const offset = (n - pts.length) * step;
  const y = (v: number) => height - 2 - (Math.min(v, max) / max) * (height - 4);
  const line = pts.map((v, i) => `${i ? "L" : "M"}${(offset + i * step).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  const area = `${line} L${w},${height} L${offset.toFixed(2)},${height} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={clsx("w-full text-accent", className)} style={{ height }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.28" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/* -------------------------------------------------------------- Empty state */

export function EmptyState({ icon, title, children, actions }: { icon: ReactNode; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="animate-page flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 flex size-16 items-center justify-center rounded-2xl border border-card-stroke bg-card text-accent shadow-card [&>svg]:size-8">
        {icon}
      </div>
      <h3 className="font-display text-[20px] leading-7 font-semibold">{title}</h3>
      {children && <p className="mt-1 max-w-md text-[14px] text-fg2">{children}</p>}
      {actions && <div className="mt-5 flex gap-2">{actions}</div>}
    </div>
  );
}
