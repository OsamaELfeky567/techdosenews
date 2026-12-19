import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test, { after, before } from 'node:test';
import { inspectVideoAudio, MIN_MEAN_VOLUME_DBFS } from '../scripts/lib/video-audio-gate.mjs';

let dir;
before(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'td-video-audio-gate-')); });
after(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

function makeFixture(name, { videoSeconds = 2, audioSeconds = videoSeconds, audio = 'tone', audioGain = 1 } = {}) {
  const output = path.join(dir, name + '.mp4');
  const args = [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=black:s=320x240:r=24:d=${videoSeconds}`,
  ];
  if (audio !== 'none') {
    const source = audio === 'silence'
      ? `anullsrc=r=48000:cl=stereo:d=${audioSeconds}`
      : `sine=frequency=1000:sample_rate=48000:duration=${audioSeconds}`;
    args.push('-f', 'lavfi', '-i', source, '-map', '0:v:0', '-map', '1:a:0');
  } else {
    args.push('-map', '0:v:0');
  }
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  if (audio !== 'none') args.push('-c:a', 'aac');
  if (audio === 'tone' && audioGain !== 1) args.push('-af', `volume=${audioGain}`);
  args.push('-movflags', '+faststart', output);
  const result = spawnSync('ffmpeg', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr || result.error?.message || 'ffmpeg fixture generation failed');
  return output;
}

test('accepts a voiced-audio media file with matching durations and logs measurable level', () => {
  const file = makeFixture('audible-match');
  const report = inspectVideoAudio(file);
  assert.equal(report.passed, true, report.failures.join(', '));
  assert.ok(report.mean_volume_dbfs > MIN_MEAN_VOLUME_DBFS);
  assert.ok(report.av_duration_difference_seconds <= 1);
});

test('rejects a file with no audio stream', () => {
  const report = inspectVideoAudio(makeFixture('no-audio', { audio: 'none' }));
  assert.equal(report.passed, false);
  assert.ok(report.failures.includes('no_audio_stream'));
  assert.equal(report.mean_volume_dbfs, null);
});

test('rejects a present but silent audio stream', () => {
  const report = inspectVideoAudio(makeFixture('silent-audio', { audio: 'silence' }));
  assert.equal(report.passed, false);
  assert.ok(report.failures.includes('mean_volume_at_or_below_threshold'));
});

test('rejects measurable audio below the configured mean-volume threshold', () => {
  const report = inspectVideoAudio(makeFixture('too-quiet', { audioGain: 0.001 }));
  assert.equal(report.passed, false);
  assert.ok(report.mean_volume_dbfs <= MIN_MEAN_VOLUME_DBFS);
  assert.ok(report.failures.includes('mean_volume_at_or_below_threshold'));
});

test('warns above one second, accepts up to three seconds, and rejects a larger mismatch', () => {
  const tolerated = inspectVideoAudio(makeFixture('duration-warning', { videoSeconds: 2, audioSeconds: 4.5 }));
  assert.equal(tolerated.passed, true, tolerated.failures.join(', '));
  assert.ok(tolerated.av_duration_difference_seconds > 1 && tolerated.av_duration_difference_seconds <= 3);
  assert.ok(tolerated.warnings.includes('av_duration_difference_over_1_second'));

  const rejected = inspectVideoAudio(makeFixture('duration-mismatch', { videoSeconds: 2, audioSeconds: 6 }));
  assert.equal(rejected.passed, false);
  assert.ok(rejected.failures.includes('av_duration_difference_exceeds_3_seconds'));
  assert.ok(rejected.warnings.includes('av_duration_difference_over_1_second'));
});
