import assert from 'node:assert/strict';
import test from 'node:test';
import {formatMinutes, remainingWholeMinutes} from '../status-bar.js';

void test('formatMinutes rounds up to whole minutes without seconds', () => {
	assert.equal(formatMinutes(1800), '30 minutes');
	assert.equal(formatMinutes(1799), '30 minutes');
	assert.equal(formatMinutes(1741), '30 minutes');
	assert.equal(formatMinutes(1740), '29 minutes');
	assert.equal(formatMinutes(60), '1 minute');
	assert.equal(formatMinutes(1), '1 minute');
	assert.equal(formatMinutes(0), '0 minutes');
	assert.equal(formatMinutes(-5), '0 minutes');
});

void test('remainingWholeMinutes rounds up and clamps negatives to zero', () => {
	assert.equal(remainingWholeMinutes(61), 2);
	assert.equal(remainingWholeMinutes(60), 1);
	assert.equal(remainingWholeMinutes(0), 0);
	assert.equal(remainingWholeMinutes(-10), 0);
});
