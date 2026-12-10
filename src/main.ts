import { createAppShell } from "./app-shell";
import { recordError } from "./log";
import { routeView } from "./routes";

const shell = createAppShell(routeView);

let listenersInstalled = false;

/** Take over the current document when it is an owned route. */
function boot(): void {
  if (!listenersInstalled) {
    listenersInstalled = true;
    window.addEventListener("error", (event) => {
      recordError(event.error ?? event.message, "window.error");
    });
    window.addEventListener("unhandledrejection", (event) => {
      recordError(event.reason, "unhandledrejection");
    });
  }
  shell.boot();
}

boot();
