import process from 'node:process';
import {createLlamaServeManager} from '../llama-server.js';
import {runTimeboxEval} from './eval-runner.js';

const llamaServer = createLlamaServeManager();

try {
	console.log('Ensuring llama.cpp is ready...');
	const ready = await llamaServer.ensureReady();
	if (ready.ok) {
		const summary = await runTimeboxEval();
		for (const result of summary.results) {
			const badge = result.passed ? 'PASS' : 'FAIL';
			console.log(
				`[${badge}] ${result.step} (${result.durationMs}ms) events=[${result.events.join(', ')}]`,
			);
			if (
				!result.passed &&
				result.error !== undefined &&
				result.error.length > 0
			) {
				console.log(`       Reason: ${result.error}`);
			}

			if (result.reply.length > 0) {
				console.log(`       Reply: ${result.reply}`);
			}
		}

		console.log(`\nEval score: ${summary.passed}/${summary.total}`);
		if (summary.passed !== summary.total) {
			process.exitCode = 1;
		}
	} else {
		console.error(ready.message);
		process.exitCode = 1;
	}
} finally {
	llamaServer.stop();
}
