import { createServer } from "node:http";

const server = createServer((_request, response) => {
	response.writeHead(200, { "content-type": "application/json" });
	response.end(JSON.stringify({ status: "ok" }));
});
server.listen(3003, "0.0.0.0", () => {
	console.log("bare-node listening on port 3003");
});
