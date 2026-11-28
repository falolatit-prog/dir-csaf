# Local verification, 2026-11-27 (US Central)

Thirteen checks executed successfully on copies of the exact GitHub blobs. Each local file was compared using git hash-object before execution. These are synthetic engineering checks, not evidence of collections accuracy or security certification.

## Backend: 6/6 passed

Command from backend: `python -m unittest -v test_extensions`. Pillow 12.3.0. Test suite completed in 0.273 s.

- Condition-change classifier on synthetic image pairs.
- Invalid image rejection.
- Idempotent photo upload and transactional inspection submission.
- Fitted recognition and held-out synthetic examples, training reuse rejection.
- Environmental range detection and fitted risk score ordering.
- Role permission checks.

| File | Verified Git blob |
|---|---|
| extensions.py | 78f55989ec15a1efb15b63213fc374287ae7e4d3 |
| dircsaf.py | df9768f9102fbdca7416f63041a8d2db8ae04142 |
| intelligence.py | ab6dc3a890a74c60c65f1f66a5d7a47589432f4a |
| stewardship.py | 7d313ad0ce811c653e086962a9a4731246674c61 |
| sync.py | c4bfd87a4943ca11d2695315d12dc8d40b1b18d1 |
| access.py | 773429039e2070b5933d5b82df2e38c0f6e5bfde |
| test_extensions.py | 7333697f774bd6231a9a45289c3a9a748dfbfb2e |

## JavaScript: 7/7 passed

Command from repository root: `node --test frontend/tests/proxy.test.cjs mobile/tests/*.test.cjs`. TAP reported 7 tests, 7 passed, 0 failed, 0 skipped (96.4 ms).

| File | Verified Git blob |
|---|---|
| frontend/api/proxy.cjs | c185db797905cd8d581fcf99cde97622abe12925 |
| frontend/tests/proxy.test.cjs | 71ca8a8680885e5f822accb68f0182db56cf23f2 |
| mobile/src/queue.cjs | 82bb68a7c15dc742a5c3ec32f4d6f2d34a213053 |
| mobile/tests/queue.test.cjs | 0fe584f809e9313dbd94547fa969ac350a5d1d3d |
| mobile/tests/inspection.test.cjs | e83b56f482585e39856b104512cdea9767f09dfc |

Network checkout was unavailable, so exact files were transferred from the repository connector and hash-checked. Full HTTP integration, browser rendering, native device behavior, Android packaging and CI results were not verified by this run. The held-out color fixtures are intentionally trivial; their classifications are not evidence of real artifact identification accuracy.
