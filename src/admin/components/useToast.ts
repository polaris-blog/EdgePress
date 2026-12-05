import { useCallback, useRef } from "react";
import { useKumoToastManager } from "@cloudflare/kumo";

type ToastVariant = "success" | "error" | "info" | "warning" | "default";

/**
 * Stable toast dispatcher. The Kumo manager object is recreated on render,
 * so it is held in a ref; otherwise functions depending on `toast` would
 * change identity every render and could retrigger data-loading effects.
 */
export function useToast() {
  const manager = useKumoToastManager();
  const managerRef = useRef(manager);
  managerRef.current = manager;

  return useCallback((title: string, variant: ToastVariant = "success", content?: string) => {
    managerRef.current.add({ title, variant, ...(content ? { content } : {}) });
  }, []);
}
