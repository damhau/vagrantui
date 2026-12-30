import {
  CheckmarkCircle20Filled,
  Dismiss16Regular,
  ErrorCircle20Filled,
  Info20Regular,
} from "@fluentui/react-icons";
import { useApp } from "../store";
import { Button } from "./ui";

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[80] flex w-[360px] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="animate-toast pointer-events-auto flex gap-3 rounded-lg border border-flyout-stroke bg-flyout p-4 shadow-flyout backdrop-blur-2xl"
        >
          <span className="mt-px flex shrink-0">
            {t.tone === "success" ? (
              <CheckmarkCircle20Filled className="text-success" />
            ) : t.tone === "critical" ? (
              <ErrorCircle20Filled className="text-critical" />
            ) : (
              <Info20Regular className="text-accent" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold break-words">{t.title}</div>
            {t.body && <div className="selectable mt-0.5 text-[13px] break-words text-fg2">{t.body}</div>}
            {t.action && (
              <Button
                size="sm"
                className="mt-2.5"
                onClick={() => {
                  t.action!.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </Button>
            )}
          </div>
          <button
            aria-label="Dismiss"
            onClick={() => dismiss(t.id)}
            className="flex size-6 shrink-0 items-center justify-center rounded-[4px] text-fg2 hover:bg-subtle-hover"
          >
            <Dismiss16Regular />
          </button>
        </div>
      ))}
    </div>
  );
}
