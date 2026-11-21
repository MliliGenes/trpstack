Bun.serve({
	hostname: "0.0.0.0",
	port: 3004,
	fetch() {
		return Response.json({ status: "ok" });
	},
});
