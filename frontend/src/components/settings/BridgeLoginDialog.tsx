"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "radix-ui";
import QRCode from "react-qr-code";
import { AlertTriangle, CheckCircle2, Loader2, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  bridgeLoginKey,
  cancelBridgeLogin,
  CHAT_BRIDGES_KEY,
  loginIsOver,
  useBridgeLoginInput,
  useBridgeLoginStatus,
  useStartBridgeLogin,
} from "@/hooks/useChat";
import { networkName } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import type { BridgeInputField, BridgeStep, ChatBridge } from "@/types/chat";
import { fieldLabelClass } from "./SettingsUi";

export function WhatsAppWarning() {
  const t = useTranslations("settings.chat");
  return (
    <p role="note" className="flex gap-2 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
      <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
      {t("whatsappWarning")}
    </p>
  );
}

function fieldMatches(field: BridgeInputField, value: string): boolean {
  if (!field.pattern) return true;
  try {
    return new RegExp(`^(?:${field.pattern})$`).test(value);
  } catch {
    return true;
  }
}

function InputStep({ fields, busy, onSubmit }: { fields: BridgeInputField[]; busy: boolean; onSubmit: (v: Record<string, string>) => void }) {
  const t = useTranslations("settings.chat");
  const [values, setValues] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const clean = Object.fromEntries(fields.map((f) => [f.id, (values[f.id] ?? "").trim()]));
    if (fields.some((f) => !clean[f.id] || !fieldMatches(f, clean[f.id]))) return;
    onSubmit(clean);
  };
  return (
    <form onSubmit={submit} className="space-y-3" data-testid="bridge-input-step">
      {fields.map((f, i) => {
        const value = values[f.id] ?? "";
        const bad = tried && (!value.trim() || !fieldMatches(f, value.trim()));
        return (
          <div key={f.id}>
            <label htmlFor={`bridge-field-${f.id}`} className={fieldLabelClass}>
              {f.type === "phone_number" ? t("phoneNumber") : f.name}
            </label>
            <Input
              id={`bridge-field-${f.id}`}
              autoFocus={i === 0}
              type={f.type === "phone_number" ? "tel" : f.type === "password" ? "password" : "text"}
              inputMode={f.type === "phone_number" ? "tel" : undefined}
              placeholder={f.type === "phone_number" ? "+46 70 123 45 67" : undefined}
              value={value}
              aria-invalid={bad || undefined}
              onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
            />
            {f.type === "phone_number" ? (
              <p className="mt-1 text-xs text-muted-foreground">{t("phoneNumberHint")}</p>
            ) : (
              f.description && <p className="mt-1 text-xs text-muted-foreground">{f.description}</p>
            )}
            {bad && <p className="mt-1 text-xs text-destructive">{t("invalidValue")}</p>}
          </div>
        );
      })}
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={busy}>
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {t("continue")}
        </Button>
      </div>
    </form>
  );
}

function StepView({
  step,
  network,
  busy,
  onInput,
  onOtherMethod,
}: {
  step: BridgeStep;
  network: string;
  busy: boolean;
  onInput: (v: Record<string, string>) => void;
  onOtherMethod: () => void;
}) {
  const t = useTranslations("settings.chat");
  switch (step.type) {
    case "display_and_wait": {
      const d = step.display_and_wait;
      return (
        <div className="space-y-4 text-center" data-testid="bridge-wait-step">
          {d.type === "qr" && d.data && (
            <>
              <p className="text-sm">{t("scanQr", { network })}</p>
              <div className="mx-auto w-fit rounded-lg bg-white p-3" data-testid="bridge-qr" data-value={d.data}>
                <QRCode value={d.data} size={208} />
              </div>
            </>
          )}
          {d.type === "code" && d.data && (
            <>
              <p className="text-sm">{t("enterCode", { network })}</p>
              <p className="select-all font-mono text-2xl font-semibold tracking-widest" data-testid="bridge-code">
                {d.data}
              </p>
            </>
          )}
          {d.type === "emoji" && d.data && (
            <>
              <p className="text-sm">{t("matchEmoji", { network })}</p>
              <p className="text-4xl">{d.data}</p>
            </>
          )}
          {step.instructions && <p className="text-xs text-muted-foreground">{step.instructions}</p>}
          <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {t("waiting")}
          </p>
        </div>
      );
    }
    case "user_input":
      return (
        <div className="space-y-3">
          {step.instructions && <p className="text-sm text-muted-foreground">{step.instructions}</p>}
          <InputStep key={step.step_id} fields={step.user_input?.fields ?? []} busy={busy} onSubmit={onInput} />
        </div>
      );
    case "cookies":
      return (
        <div className="space-y-3">
          <p className="text-sm">{t("cookiesUnsupported")}</p>
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={onOtherMethod}>
              {t("otherMethod")}
            </Button>
          </div>
        </div>
      );
    default:
      return <p className="text-sm text-muted-foreground">{t("unknownStep")}</p>;
  }
}

/**
 * Add account: choose how to sign in (QR code, pairing code by phone
 * number, ...), then follow the bridge's steps. New QR or pairing codes
 * come over the WebSocket (ChatBridgeLogin), with polling every 2 s as the
 * fallback. Closing the dialog before the end cancels the sign-in.
 */
export function BridgeLoginDialog({ bridge, onClose }: { bridge: ChatBridge; onClose: () => void }) {
  const t = useTranslations("settings.chat");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const network = networkName(bridge.network ?? bridge.id);
  // A sign-in already running (another tab, a reload) is picked up.
  const [active, setActive] = useState(!!bridge.active_login);
  const initialLogin = useRef(bridge.active_login);
  useEffect(() => {
    if (initialLogin.current) qc.setQueryData(bridgeLoginKey(bridge.id), initialLogin.current);
    else qc.removeQueries({ queryKey: bridgeLoginKey(bridge.id) });
  }, [qc, bridge.id]);
  const start = useStartBridgeLogin(bridge.id);
  const input = useBridgeLoginInput(bridge.id);
  const status = useBridgeLoginStatus(bridge.id, active);
  const current = active ? status.data : undefined;
  const over = loginIsOver(current);
  const flows = bridge.login_flows ?? [];

  const result: "complete" | "error" | "cancelled" | null = current?.finished
    ? current.finished.result
    : current?.step?.type === "complete"
      ? "complete"
      : current?.step?.type === "error"
        ? "error"
        : null;
  const errorStep = current?.finished?.step ?? current?.step;
  const errorText = errorStep && errorStep.type === "error" ? errorStep.error : undefined;

  useEffect(() => {
    if (result === "complete") qc.invalidateQueries({ queryKey: CHAT_BRIDGES_KEY });
  }, [result, qc]);

  // Cancel a sign-in still running when the dialog goes away.
  const live = useRef<string | null>(null);
  const liveId = active && current && !over ? current.login_id : null;
  useEffect(() => {
    live.current = liveId;
  }, [liveId]);
  useEffect(
    () => () => {
      if (live.current) void cancelBridgeLogin(bridge.id, live.current).catch(() => {});
    },
    [bridge.id],
  );

  const choose = (flow: string) => {
    qc.removeQueries({ queryKey: bridgeLoginKey(bridge.id) });
    start.mutate(flow, { onSuccess: () => setActive(true) });
  };

  const restart = () => {
    if (live.current) void cancelBridgeLogin(bridge.id, live.current).catch(() => {});
    live.current = null;
    qc.removeQueries({ queryKey: bridgeLoginKey(bridge.id) });
    start.reset();
    input.reset();
    setActive(false);
  };

  const submitInput = (values: Record<string, string>) => {
    if (!current) return;
    input.mutate({ loginId: current.login_id, values });
  };

  let body: React.ReactNode;
  if (result === "complete") {
    body = (
      <div className="space-y-4 text-center" data-testid="bridge-login-complete">
        <CheckCircle2 className="mx-auto size-10 text-green-600" aria-hidden />
        <p className="text-sm">{t("success", { network })}</p>
        <Button size="sm" onClick={onClose}>
          {tc("done")}
        </Button>
      </div>
    );
  } else if (result) {
    body = (
      <div className="space-y-4" data-testid="bridge-login-failed">
        <p role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {result === "cancelled" ? t("cancelled") : errorText ? t("failed", { error: errorText }) : t("failedUnknown")}
        </p>
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={restart}>
            {t("tryAgain")}
          </Button>
        </div>
      </div>
    );
  } else if (active && current?.step) {
    body = (
      <>
        {input.error && (
          <p role="alert" className="mb-3 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {t("failed", { error: input.error.message })}
          </p>
        )}
        <StepView step={current.step} network={network} busy={input.isPending} onInput={submitInput} onOtherMethod={restart} />
      </>
    );
  } else if (active || start.isPending) {
    body = (
      <div className="flex justify-center p-6">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        {start.error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {t("startFailed", { error: start.error.message })}
          </p>
        )}
        <p className="text-sm">{t("chooseMethod")}</p>
        <div className="space-y-2">
          {flows.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => choose(f.id)}
              className="w-full rounded-lg border border-border p-3 text-left transition-colors hover:bg-accent"
            >
              <div className="text-sm font-medium">{f.name}</div>
              {f.description && <div className="mt-0.5 text-xs text-muted-foreground">{f.description}</div>}
            </button>
          ))}
          {flows.length === 0 && <p className="text-sm text-muted-foreground">{t("noMethods")}</p>}
        </div>
      </div>
    );
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
        <Dialog.Content
          data-testid="bridge-login-dialog"
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-background p-6 shadow-2xl"
        >
          <Dialog.Title className="mb-1 text-lg font-semibold">{t("dialogTitle", { network })}</Dialog.Title>
          <Dialog.Description className="mb-4 text-sm text-muted-foreground">{t("dialogDescription", { network })}</Dialog.Description>
          <Dialog.Close asChild>
            <button
              type="button"
              aria-label={tc("close")}
              className="absolute right-4 top-4 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </Dialog.Close>
          {(bridge.network ?? bridge.id) === "whatsapp" && !result && (
            <div className="mb-4">
              <WhatsAppWarning />
            </div>
          )}
          {body}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
