import { useState } from "react";

export default function App() {
	const [count, setCount] = useState(0);

	return (
		<main className="app">
			<p className="eyebrow">TRPSTACK STARTER</p>
			<h1>web</h1>
			<p>Your app is ready. Start building something useful.</p>
			<button type="button" onClick={() => setCount((value) => value + 1)}>
				Clicks: {count}
			</button>
		</main>
	);
}
