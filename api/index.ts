// Vercel: the same Hono app as a serverless function. Static pages are served from web/.
import { handle } from "hono/vercel";
import { createApp } from "../src/server/app.ts";

export default { fetch: handle(createApp()) };
