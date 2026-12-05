// Local server: `npm run dev`, then open http://localhost:8787
import "dotenv/config";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";

const app = createApp();
app.use("/*", serveStatic({ root: "./web" }));
const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, () => console.log(`Cite & Pay on http://localhost:${port}`));
