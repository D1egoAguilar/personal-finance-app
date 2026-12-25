"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { initialState, type ActionState } from "@/lib/action-state";
import { cx } from "./ui";

type Action = (state: ActionState, fd: FormData) => Promise<ActionState>;

/**
 * Formulario conectado a una Server Action.
 * - No se limpia si hay error (se conserva lo capturado).
 * - Se limpia solo si resetOnSuccess y la acción fue exitosa.
 * - confirmText pide confirmación antes de enviar (acciones destructivas).
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess = false,
  confirmText,
  messageClassName,
  onSuccess,
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  confirmText?: string;
  messageClassName?: string;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.at && state.ok) {
      if (state.redirectTo) {
        window.location.assign(state.redirectTo);
        return;
      }
      if (resetOnSuccess) ref.current?.reset();
      onSuccess?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.at]);

  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirmText && !window.confirm(confirmText)) return;
        // Incluye el botón que envió el formulario (name/value), p. ej. "resuelto" vs "descartado".
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const fd = new FormData(e.currentTarget, submitter);
        startTransition(() => formAction(fd));
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {state.message && (
        <p role="status" className={cx("mt-2 text-xs", state.ok ? "text-pos" : "text-neg", messageClassName)}>
          {state.message}
        </p>
      )}
    </form>
  );
}
