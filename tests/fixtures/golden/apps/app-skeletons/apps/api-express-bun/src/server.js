import express from "express";

const app = express();
app.get("/health", (_request, response) => response.json({ status: "ok" }));
app.listen(3001, "0.0.0.0", () => {
	console.log("api-express-bun listening on port 3001");
});
