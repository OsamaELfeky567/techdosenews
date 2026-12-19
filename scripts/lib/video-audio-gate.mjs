import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const MIN_MEAN_VOLUME_DBFS = -35;
export const AV_DURATION_WARNING_THRESHOLD_SECONDS = 1;
export const MAX_AV_DURATION_DIFF_SECONDS = 3;

function streamDurationSeconds(stream) {
  const direct = Number(stream?.duration);
  if (Number.isFinite(direct) && direct >= 0) return direct;

  const ticks = Number(stream?.duration_ts);
  const timeBase = String(stream?.time_base || '').split('/').map(Number);
  if (Number.isFinite(ticks) && timeBase.length === 2 && Number.isFinite(timeBase[0]) && Number.isFinite(timeBase[1]) && timeBase[1] !== 0) {
    const duration = ticks * timeBase[0] / timeBase[1];
    if (Number.isFinite(duration) && duration >= 0) return duration;
  }
  return null;
}

function preferredStream(streams) {
  return streams.find(stream => Number(stream?.disposition?.default) === 1) || streams[0] || null;
}

function rounded(value, digits = 3) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

export function serializeMediaReport(report) {
  return {
    ...report,
    mean_volume_dbfs: report.mean_volume_dbfs === Number.NEGATIVE_INFINITY
      ? '-inf'
      : rounded(report.mean_volume_dbfs, 1),
  };
}

export function inspectVideoAudio(file) {
  const report = {
    file: file ? path.basename(file) : null,
    video_duration_seconds: null,
    audio_duration_seconds: null,
    av_duration_difference_seconds: null,
    mean_volume_dbfs: null,
    minimum_mean_volume_dbfs: MIN_MEAN_VOLUME_DBFS,
    av_duration_warning_threshold_seconds: AV_DURATION_WARNING_THRESHOLD_SECONDS,
    maximum_av_duration_difference_seconds: MAX_AV_DURATION_DIFF_SECONDS,
    passed: false,
    failures: [],
    warnings: [],
  };
  const fail = reason => report.failures.push(reason);

  if (!file) {
    fail('missing_file_argument');
    return report;
  }
  if (!fs.existsSync(file)) {
    fail('input_file_not_found');
    return report;
  }

  const probe = spawnSync('ffprobe', [
    '-v', 'error', '-show_streams', '-of', 'json', file,
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (probe.error || probe.status !== 0) {
    fail(`ffprobe_failed: ${probe.error?.message || String(probe.stderr || '').trim() || `exit ${probe.status}`}`);
    return report;
  }

  let parsed;
  try {
    parsed = JSON.parse(probe.stdout || '{}');
  } catch (error) {
    fail(`ffprobe_invalid_json: ${error.message}`);
    return report;
  }

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = preferredStream(streams.filter(stream => stream.codec_type === 'video'));
  const audio = preferredStream(streams.filter(stream => stream.codec_type === 'audio'));
  if (!video) fail('no_video_stream');
  if (!audio) fail('no_audio_stream');

  let videoDuration = null;
  let audioDuration = null;
  if (video) {
    videoDuration = streamDurationSeconds(video);
    report.video_duration_seconds = rounded(videoDuration);
    if (report.video_duration_seconds === null) fail('video_stream_duration_unavailable');
  }
  if (audio) {
    audioDuration = streamDurationSeconds(audio);
    report.audio_duration_seconds = rounded(audioDuration);
    if (report.audio_duration_seconds === null) fail('audio_stream_duration_unavailable');

    const level = spawnSync('ffmpeg', [
      '-hide_banner', '-nostats', '-i', file,
      '-map', `0:${audio.index}`,
      '-vn', '-sn', '-dn', '-af', 'volumedetect', '-f', 'null', '-',
    ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    const diagnostic = `${level.stderr || ''}\n${level.stdout || ''}`;
    if (level.error || level.status !== 0) {
      fail(`ffmpeg_audio_analysis_failed: ${level.error?.message || String(level.stderr || '').trim() || `exit ${level.status}`}`);
    } else {
      const match = diagnostic.match(/mean_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/i);
      if (!match) {
        fail('mean_volume_unavailable');
      } else {
        report.mean_volume_dbfs = match[1].toLowerCase() === '-inf' ? Number.NEGATIVE_INFINITY : Number(match[1]);
        if (!Number.isFinite(report.mean_volume_dbfs) || report.mean_volume_dbfs <= MIN_MEAN_VOLUME_DBFS) {
          fail('mean_volume_at_or_below_threshold');
        }
      }
    }
  }

  if (Number.isFinite(videoDuration) && Number.isFinite(audioDuration)) {
    const difference = Math.abs(videoDuration - audioDuration);
    report.av_duration_difference_seconds = rounded(difference);
    if (difference > AV_DURATION_WARNING_THRESHOLD_SECONDS + 1e-9) {
      report.warnings.push('av_duration_difference_over_1_second');
    }
    if (difference > MAX_AV_DURATION_DIFF_SECONDS + 1e-9) {
      fail('av_duration_difference_exceeds_3_seconds');
    }
  }

  report.passed = report.failures.length === 0;
  return report;
}
