"use client";

import { Component, type ReactNode } from "react";
import { useTranslations } from "@/lib/i18n";

type Props = { children: ReactNode };
type State = { error: Error | null };

function ErrorFallback({ message }: { message: string }) {
  const t = useTranslations("shell");
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <p className="text-sm font-medium text-foreground">{t("errorTitle")}</p>
      <p className="max-w-sm text-xs text-muted-foreground">{message}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent transition-colors"
      >
        {t("reload")}
      </button>
    </div>
  );
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    if (this.state.error) {
      return <ErrorFallback message={this.state.error.message} />;
    }
    return this.props.children;
  }
}
