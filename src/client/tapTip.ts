import { useEffect, useRef, useState, type PointerEvent } from "react";

/**
 * Aide au toucher : sur téléphone il n'y a pas de survol, alors un appui ouvre l'info-bulle et
 * un appui ailleurs (ou Échap) la referme. À la souris, le survol suffit et le clic ne change rien.
 */
export function useTapTip<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [open, setOpen] = useState(false);
  const pointer = useRef("mouse");

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    // Un défilement de la page fait perdre le lien entre l'aide et ce qu'elle décrit.
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, { passive: true });
    return () => {
      window.removeEventListener("scroll", close);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return {
    ref,
    open,
    props: {
      onPointerDown: (e: PointerEvent) => { pointer.current = e.pointerType; },
      onClick: () => pointer.current !== "mouse" && setOpen((o) => !o),
    },
  };
}
