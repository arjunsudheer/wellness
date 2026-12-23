#!/usr/bin/env node
import {render} from 'ink';
import App from './app.js';

const name = process.argv.slice(2).join(' ') || undefined;
render(<App name={name} />);
