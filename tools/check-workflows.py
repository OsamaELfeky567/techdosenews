#!/usr/bin/env python3
"""Parse every GitHub Actions workflow file and fail loudly on invalid YAML.

Why this exists: on 11 Dec 2026 a colon inside a step name made generate.yml invalid YAML, so every
run failed for two and a half hours while the site published nothing and nothing said so. A workflow
file that does not parse is the one failure that disables its own alarm, so it is checked by a
different workflow that only touches this directory.
"""
import sys
import glob
import yaml

bad = 0
files = sorted(glob.glob('.github/workflows/*.yml') + glob.glob('.github/workflows/*.yaml'))
for path in files:
    try:
        with open(path, encoding='utf-8') as fh:
            doc = yaml.safe_load(fh)
    except Exception as exc:
        bad += 1
        print(f'INVALID  {path}: {exc}')
        continue
    if not isinstance(doc, dict):
        bad += 1
        print(f'INVALID  {path}: top level is not a mapping')
        continue
    if 'on' not in doc and True not in doc:
        bad += 1
        print(f'INVALID  {path}: no trigger (on:)')
        continue
    jobs = doc.get('jobs')
    if not isinstance(jobs, dict) or not jobs:
        bad += 1
        print(f'INVALID  {path}: no jobs')
        continue
    print(f'ok       {path} ({len(jobs)} job(s))')

print(f'\n{len(files) - bad}/{len(files)} workflow files parse')
sys.exit(1 if bad else 0)
