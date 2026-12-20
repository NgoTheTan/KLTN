import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0,
  );
}

/**
 * Traps keyboard Tab focus inside an open modal/drawer, moves initial focus
 * into the dialog, and restores focus to the trigger element on close.
 */
export function useDialogFocusTrap<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  paused = false,
): RefObject<T> {
  const containerRef = useRef<T>(null);
  const previousActiveRef = useRef<HTMLElement | null>(null);

  // Capture trigger element once when dialog opens; restore only when dialog fully closes
  useEffect(() => {
    if (!open) return;
    previousActiveRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const prev = previousActiveRef.current;
      previousActiveRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  // Trap Tab focus and inert background siblings while open and not paused by a nested dialog
  useEffect(() => {
    if (!open || paused) return;

    const inertedElements: HTMLElement[] = [];
    const applyInert = () => {
      let node: HTMLElement | null = containerRef.current;
      while (node && node !== document.body && node.parentElement) {
        const parent = node.parentElement;
        for (const child of Array.from(parent.children)) {
          if (child === node || !(child instanceof HTMLElement)) continue;
          if (!('inert' in child) || child.inert) continue;
          child.inert = true;
          inertedElements.push(child);
        }
        node = parent;
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      applyInert();
      if (container.contains(document.activeElement)) return;
      const focusable = getFocusableElements(container);
      if (focusable.length > 0) {
        focusable[0]!.focus();
      } else {
        container.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;

      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const activeEl = document.activeElement as HTMLElement | null;

      if (!activeEl || !container.contains(activeEl)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }

      if (e.shiftKey) {
        if (activeEl === first || activeEl === container) {
          e.preventDefault();
          last.focus();
        }
      } else if (activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', handleKeyDown);
      for (const el of inertedElements) {
        if (el.isConnected) {
          el.inert = false;
        }
      }
    };
  }, [open, paused]);

  return containerRef;
}
