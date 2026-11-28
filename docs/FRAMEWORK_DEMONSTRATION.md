# DIR-CSAF framework demonstration
The public demonstration at /demo.html is a guided proof of concept, not an institutional production deployment. It uses real public-domain collection photographs and controlled evidence exercises. No dedicated API host, database, account or Android publication is required. The Vercel image relay and browser model download require internet access.

## Run the demonstration
1. Open the landing page and choose Run the framework.
2. Select an Open Access Met object. Run DINOv2 recognition with the controlled transformed image or an uploaded image. Compare candidate source records.
3. Compare an earlier and later photograph, or use the controlled image alteration. Review the spatial feature differences. This is not a damage segmentation model.
4. Reconcile controlled catalog, movement and inspection records. A visual candidate disagreement is an advisory finding. The exercise does not assert any real institutional discrepancy.
5. Enter observed condition and environmental evidence or explicitly labeled scenario notes, then generate the preservation plan. The plan uses evidence-ordering rules and learned image findings; it does not claim a trained deterioration forecast without labeled longitudinal outcomes.
6. Run the controlled retrieval benchmark. Both methods use the same gallery and transformed-source queries. The benchmark compares DINOv2 with a spatial RGB baseline. These are not independent field captures.
7. Export findings as JSON. The export includes source references, model revision, image hashes, method, scope, rankings and computed metrics. Preserve the original source images and uploaded photos separately if reproduction is required. Files remain in browser memory; uploaded images are not sent to a model service.

## Independent-view experiment
The existing Python program backend/benchmark_public_vision.py uses the Met Collection API primary and additional photographs, checks Open Access status, retains image hashes, excludes exact duplicates, and compares the pinned Facebook DINOv2 model with an RGB baseline. Run in a network-enabled Python environment from the repository root:

```sh
python -m pip install -r backend/requirements.txt -r backend/requirements-vision.txt
python backend/benchmark_public_vision.py > public-vision-results.json
```

Only use results when the script reports measured_exploratory; insufficient_coverage is not an accuracy finding. This Python model differs in runtime/quantization from the browser model; do not pool scores. Alternate published views do not necessarily establish independent capture sessions.

## Evidence boundaries
The three objectives are inventory accountability, preservation planning and safeguarding cultural heritage. Public images demonstrate visual methods; controlled movement scenarios demonstrate software behavior; preservation planning demonstrates evidence-guided decisions. No reduction in real losses or deterioration, institutional adoption, or calibrated forecast is established by these demonstrations. The mobile and persistent backend implementation remain separate from this proof of concept.
