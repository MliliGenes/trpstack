import { serve } from "@hono/node-server";
import { Hono } from "hono";

const app = new Hono();

app.get("/health", (context) => context.json({ status: "ok" }));

serve({ fetch: app.fetch, hostname: "0.0.0.0", port: 3000 });
