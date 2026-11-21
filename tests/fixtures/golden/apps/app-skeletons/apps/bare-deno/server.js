Deno.serve({ hostname: "0.0.0.0", port: 3005 }, () =>
	Response.json({ status: "ok" }),
);
