import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { createRoot, type Root } from "react-dom/client";
import type { ReactNode } from "react";

export type ToolResult = {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: unknown;
};

export function textFrom(result: ToolResult): string {
  return result.content?.find((part) => part.type === "text")?.text ?? "";
}

export function dataFrom<T>(result: ToolResult): T | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as T;
  }
  return null;
}

function applyTheme(app: App) {
  const ctx = app.getHostContext();
  if (ctx?.theme === "dark" || ctx?.theme === "light") {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx?.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

export function mountWidget(
  name: string,
  render: (result: ToolResult | null, app: App) => ReactNode,
) {
  const el = document.getElementById("root");
  if (!el) throw new Error("Missing #root");
  const root: Root = createRoot(el);
  const app = new App({ name, version: "0.0.1" }, {}, { autoResize: true });
  let latest: ToolResult | null = null;

  const paint = () => {
    applyTheme(app);
    root.render(render(latest, app));
  };

  app.onhostcontextchanged = paint;
  app.ontoolresult = (result) => {
    latest = result as ToolResult;
    paint();
  };
  void app.connect().then(paint);
}
