#!/usr/bin/env node
import { inspectVideoAudio, serializeMediaReport } from './lib/video-audio-gate.mjs';

const index = process.argv.indexOf('--file');
const file = index >= 0 ? process.argv[index + 1] : '';
if (!file) {
  console.error('usage: node scripts/check-video-audio.mjs --file <video-file>');
  process.exit(2);
}

const report = inspectVideoAudio(file);
console.log(JSON.stringify(serializeMediaReport(report)));
if (!report.passed) process.exitCode = 1;
