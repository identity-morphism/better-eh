import { fail } from "../log";

/**
 * Run a mount inside a view transition so the old view cross-fades into the new one, falling back
 * to running it directly when the document cannot start one: an engine without the API, a reader
 * who asked for reduced motion, a hidden document or a busy compositor.
 *
 * The browser captures the old view first and runs the callback in a later task, so the flag below
 * records whether the mount already happened: a refused transition lands as a throw before the
 * callback ever ran and renders directly, while a throw after it is reported rather than retried.
 */
export function crossFade(run: () => void): void {
  const start = Reflect.get(document, "startViewTransition") as
    ((callback: () => void) => { finished: Promise<unknown> }) | undefined;
  const reducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (start === undefined || reducedMotion) {
    run();
    return;
  }

  let rendered = false;
  // Read through a call so the check is not narrowed to the value it had before the browser ran
  // the callback.
  const hasRendered = (): boolean => rendered;
  const render = (): void => {
    rendered = true;
    run();
  };
  try {
    const transition = start.call(document, render);
    void transition.finished.catch((error: unknown) => {
      fail("cross-faded mount failed", error);
    });
  } catch (error) {
    if (!hasRendered()) {
      // The mount matters more than the animation, so render it directly. A throw here reaches
      // the shell.
      render();
      return;
    }
    fail("view transition refused", error);
  }
}
