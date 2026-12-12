import * as esbuild from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "widgets", "dist");
mkdirSync(dist, { recursive: true });

const widgets = [
  { entry: "orders-table/main.tsx", file: "orders-table.html", title: "Orders table" },
  { entry: "sales-chart/main.tsx", file: "sales-chart.html", title: "Sales chart" },
  { entry: "order-form/main.tsx", file: "order-form.html", title: "Order form" },
  { entry: "task-status/main.tsx", file: "task-status.html", title: "Task status" },
];

const css = readFileSync(join(root, "widgets", "shared", "theme.css"), "utf8");

for (const widget of widgets) {
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [join("widgets", widget.entry)],
    bundle: true,
    minify: true,
    format: "iife",
    platform: "browser",
    target: ["es2022"],
    jsx: "automatic",
    write: false,
    logLevel: "warning",
    legalComments: "none",
    mainFields: ["browser", "module", "main"],
    conditions: ["browser"],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const js = result.outputFiles[0]?.text ?? "";
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${widget.title}</title>
  <style>${css}</style>
</head>
<body>
  <div id="root"></div>
  <script>${js}</script>
</body>
</html>
`;
  writeFileSync(join(dist, widget.file), html);
}

console.log("Built widgets:", widgets.map((w) => w.title).join(", "));
