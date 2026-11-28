# External conservation evaluation, protocol v1
Registered November 28, 2026. No measured external model result at registration.

## A. ArtInsight damage-region pilot (execution workflow)
Source: Francisco M. García-Moreno et al., ArtInsight Dataset, Universidad de Granada, 2025, https://doi.org/10.5281/zenodo.15640972 (CC BY 4.0). Parquet representation: https://huggingface.co/datasets/biglam/artinsight-painting-deterioration/tree/6cfa3c9151607f3539ccf40e64d9b8fbfa667486 . The deposit and mirror list 14 training and 6 testing images. Mirror distinguishes polygon annotations from zero-extent points. Two strata: loss of painting layer and stucco filler. Do not infer that filler is active damage.
Freeze the publisher's painting-separated splits. At 518 px, label fully in-image 14-pixel patches positive when polygon coverage is at least 25%, background when coverage is zero and no annotated point occurs. Exclude mixed regions and padding. Fit a fixed logistic regression on frozen DINOv2 patch representations and a separate classifier using RGB mean, variation and grayscale gradient features. Weight paintings equally during fitting. Use identical labels and patch locations. Report per-painting AP, ROC AUC, precision, recall and F1 at 0.5, and macro averages over evaluable paintings. Include constant prevalence comparator. Do not treat unmarked background as independently confirmed sound. No tuning on test paintings. Small sample; do not claim statistical or institutional superiority.
Run: python backend/benchmark_artinsight.py --output artinsight-result.json
CI: External ArtInsight conservation pilot, artifacts contain JSON and console log. If unavailable, record failure without substituting synthetic data.

## B. Documented treatment case evidence
Smithsonian American Art Museum: https://americanart.si.edu/art/conservation/before-after . Eight examples include historic paintings, a bronze sculpture and paper works. Public descriptions associate observed condition and conservation treatment with an object. Examples: Miss Satterlee (surface discoloration), Herma (packing-related surface corrosion), Four Portraits of a Man in Different Headgear (paper fracture), Purple Grackle (paper deformation and losses). The publication does not provide a uniform timed environmental series or untreated comparison group. These are treatment case studies, not 90-day forecasting labels. Verify photo-specific reuse rights before downloading or redistributing. 
Kress Paintings Conservation: https://www.kressconservation.org/About/About-the-Site and https://www.kressconservation.org/conserved-artwork . Open access examination, treatment and imaging records; inspect object-level dates and reuse terms before admitting evidence. No claim of a usable 90-day labeled cohort yet.

## C. Inventory accountability
Smithsonian OIG collections management report: https://www.si.edu/Content/OIG/Audits/2020/OIG-A-20-05.pdf . Use published findings to define discrepancy classes and evidence needs, not to fabricate individual accession records or movement events. Compare DIR-CSAF and existing staff procedure on the same authorized sample with independent adjudication. Record true/false positives, false negatives, unresolved records, time to reconciliation and follow-up completeness. No audit-derived object-level pilot result at registration.

## D. Longitudinal preservation
Need authorized object-level observations with dated images, independent condition review, environmental data and documented movements; follow-up 75–105 days later. Include objects with and without worsening. Freeze a time cutoff, train on at least 20 distinct objects and evaluate on at least 10 later distinct objects with both outcome classes (minimum feasibility, not adequate evidence for generalization). Compare against condition-only and prevalence baselines, report Brier scores, uncertainty and missing-data abstention. Document interventions and exposure changes; observational forecasts cannot establish causal benefit. No real cohort obtained yet.
 
## Acceptance boundaries
External region detection tests one computer vision component. It does not demonstrate inventory control, future deterioration prediction, operational improvement or preservation outcomes. The browser and mobile app remain separate from this offline pilot. Institutional data must be authorized, anonymized as appropriate and stored outside the public repository.

## E. Executable institutional comparisons
Two private-input evaluators are implemented. They require a frozen protocol timestamp, authorization reference, pseudonymous object identifiers, identical evidence-snapshot SHA-256 values for both methods, separate reviewers and independent blinded adjudication. These declarations are input assertions and do not authenticate the institution or reviewers. Never commit actual private pilot input or object locations.

### Inventory accountability
`python backend/evaluate_inventory_pilot.py PRIVATE/inventory.json --output PRIVATE/inventory-result.json`

Input schema: scope (authorized_institutional or controlled_fixture), protocol_id, institution_code, authorization_ref, protocol_frozen_at, cases. Each case includes case_id, object_code, evidence_snapshot_sha256, adjudicator, adjudication_ref, adjudicator_blinded, adjudicated_at, truth, existing_procedure, dircsaf. Truth and both methods' findings are complete mappings of location_conflict, movement_chain_conflict, identifier_conflict and missing_evidence to present, absent or unresolved. Each method includes reviewer, evidence_snapshot_sha256, blinded_to_other_result, completed_at, positive measured seconds and findings. Report confusion counts, explicit abstentions, adjudication coverage, recall and specificity including abstentions, precision, paired differences, median paired seconds saved and an exploratory clustered bootstrap over distinct objects when at least ten exist. Unresolved truth is excluded and counted. Predeclare sample, procedures, reviewer allocation and timing start/end; counterbalance reviewer assignments across objects to reduce reviewer confounding.

### Preservation planning
`python backend/evaluate_preservation_pilot.py PRIVATE/planning.json --output PRIVATE/planning-result.json`

Input schema: scope, protocol_id, institution_code, authorization_ref, protocol_frozen_at, expert_reviewer, expert_rubric_ref, adjudication_ref, expert_blinded, adjudicated_at, budget_frozen_before_review, review_budget, cases, existing_procedure, dircsaf. Each case includes object_code, evidence_snapshot_sha256, expert_priority (0-3 or null when unresolved). Predeclare the meaning of each grade with the conservator (3 is urgent), review budget and eligible cohort. Each method includes reviewer, blinded_to_other_result, completed_at, snapshot_hashes (object-code to evidence hash mapping), ranking (ordered object codes) and abstained (remaining codes). Both methods must cover the same cohort. Report urgent-case retrieval and precision at fixed budget, unresolved selections, urgent abstentions, and NDCG only if all priorities are adjudicated. This measures agreement with expert judgment, not future damage prevented.

### Verification record
Eight Python unittest cases passed locally on source files whose Git blob hashes matched the repository exactly: four inventory evaluation tests and four preservation planning tests. These are controlled software checks; no actual institution provided inputs. No external ArtInsight result was accessible in the connector at this checkpoint; local DNS cannot resolve huggingface.co or api.github.com. Do not report external performance until a successful measured JSON is retrieved and reviewed.

## Measured ArtInsight external pilot (November 28, 2026)

The corrected benchmark completed on the fixed 14-training/6-held-out painting split. Run: https://github.com/falolatit-prog/dir-csaf/actions/runs/46172597503 ; artifact: https://github.com/falolatit-prog/dir-csaf/actions/runs/46172597503/artifacts/15274586766 . Source commit 17b4ef762fc0c4c65a3b89749120cbded2cd4926. Initial run 46170845432 stopped on unexpected annotation geometry; the correction decoded the published geometry label vocabulary and excluded degenerate polygon pixels from background. No model, split or decision threshold was tuned on test results. Four geometry/scoring tests passed in the successful run. The run retained 20 image hashes and per-painting statistics.

| Macro metric | DINOv2 | RGB/texture | Constant prevalence |
|---|---:|---:|---:|
| Average precision | 0.499962 | 0.562471 | 0.213709 |
| ROC AUC | 0.826338 | 0.851950 | 0.500000 |
| Precision at 0.5 | 0.455219 | 0.378958 | 0 |
| Recall at 0.5 | 0.447154 | 0.406394 | 0 |
| F1 at 0.5 | 0.302338 | 0.367275 | 0 |

DINOv2 beats the constant prevalence comparator but does not establish superiority over the RGB/texture classifier. It has higher macro precision and recall at the fixed threshold but lower macro average precision, ROC AUC and F1. Macro F1 is the average of painting-level F1 scores, not the harmonic mean of macro precision and recall. With six test paintings, ambiguous background labels and mixed annotation types, the result is exploratory and does not warrant deployment of a damage-region classifier as validated. Keep both baselines. A later independent evaluation should examine resolution, material strata, capture differences and uncertainty on new data, not repeatedly tune this held-out set. No institutional or longitudinal outcome is established.
