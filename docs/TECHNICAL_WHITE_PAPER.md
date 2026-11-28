# DIR-CSAF: Data-Informed, Risk-Based Collections Stewardship and Accountability Framework

**Technical white paper | Draft v0.3 | November 28, 2026**

## Abstract

DIR-CSAF integrates computer vision, collection records, environmental observations, and longitudinal condition assessments into an evidence-linked stewardship workflow for museums and archives. Its purpose is to improve inventory accountability, support preservation planning and safeguard cultural heritage through earlier detection of discrepancies, transparent prioritization, documented intervention and independent follow-up. The implementation includes a static browser workspace, an offline-first React Native application with SQLite, and an optional institutional Python API. DINOv2 representations support image retrieval and spatial feature-change analysis; a regularized logistic model evaluates later recorded condition worsening against condition-only and prevalence baselines. The current evidence establishes selected engineering behavior on controlled fixtures. An external painting-region pilot has completed; DINOv2 did not establish superiority over conventional color and texture features. Authentic longitudinal and institution-level comparative results remain unavailable. The framework does not equate visual similarity with verified identity or changes in feature space with diagnosed deterioration.

## 1. Context and objectives

Collection cataloging, condition reporting, movement control and risk-based preservation are established practices [1–4]. Digital catalog records and AI-assisted image retrieval are supporting capabilities rather than sufficient differentiators. DIR-CSAF connects these functions to a closed-loop workflow: observe, detect, prioritize, assign, intervene, verify and reopen if unresolved. The objectives are to improve the detection and reconciliation of inventory discrepancies, enable more informed allocation of limited conservation resources, and support documented mitigation of collection risks. Scalability across institutions and object types is an evaluation objective, not an established result. The implementation can supplement existing collection management systems; it does not claim to replace professional conservation judgment.

## 2. Architecture and evidence model

The browser workspace uses IndexedDB for locally registered accessions, up to five reference photographs, staff-approved tags, inspections, movements and corrective actions. It uses Transformers.js for DINOv2 and optional CLIP tag suggestions. The native application uses SQLite and persistent app photo storage, a version-checked write adapter, a non-destructive import of previous local records, and shared stewardship logic. Native photographs are JPEG derivatives; file hashes describe stored bytes, not the unmodified camera capture. Native ONNX inference is implemented but not device-verified. An institutional Python API retains separate records, role-based access tokens, image evidence, model findings, sync receipts, actions and audit events. Docker Compose supports a private network, persistent storage and an HTTPS gateway. The native standalone workspace and institutional synchronization screen are distinct; full synchronization of the new local record schema is not yet implemented.

An object identifier is assigned by authorized staff. Identity, location, condition, evidence, environmental exposure and review outcomes are independent fields. Photo hashes, model versions, evidence references, staff identifiers and timestamps support review. A hash establishes byte integrity, not physical authenticity, capture time or provenance. Local staff identifiers are self-reported; the local database is not encrypted or an immutable institutional audit authority.

## 3. Learned visual intelligence

DINOv2 is a pretrained self-supervised visual encoder [5]. The browser uses the pinned Xenova/dinov2-small ONNX representation with a quantized runtime. Native code downloads the corresponding 24.5 MB model, checks the published SHA-256, and loads it via ONNX Runtime [6–7]. Native preprocessing uses aspect-preserving white padding, bilinear interpolation and ImageNet normalization with a 224 × 224 input. The expected output has 257 tokens of 384 dimensions: one global token and a 16 × 16 patch grid. Native and browser preprocessing are separately versioned; their embeddings are not assumed interchangeable.

Given query embedding q and reference r, cosine similarity s(q,r) = (q·r)/(||q|| ||r||). Multiple photographs are grouped by accession and ranked by maximum compatible-reference similarity. An exact query-file hash is excluded when evaluating independent evidence. The fixed public-gallery demonstration uses an exploratory rejection cutoff derived from withheld reference queries and a top-two margin, with separate evaluation query objects. Local collections without sufficient independent calibration return unverified visual neighbors, not accepted identities. A staff member checks the accession before an inspection is attached. Browser CLIP suggestions classify against a bounded vocabulary; the native application suggests existing staff-approved tags from visual neighbors. Neither establishes material composition or authenticity.

For earlier and later photographs, patch distance d_j = 1 - cosine(p_j,t_j), j=1,...,256. The system retains the spatial grid, mean and maximum distances and hashes of both photographs. This is feature-change visualization, not a damage segmentation or diagnosis. Pose, illumination, scale, handling and image compression can alter the representation. Only a staff-attested matched capture contributes the mean to multimodal risk inputs; even then physical change requires professional review. Failed inference remains unavailable rather than silently substituting a result.

## 4. Inventory and preservation decisions

The movement workflow records origin, destination, staff and authorization reference; an invalid origin-to-destination chain is rejected. Inspections compare observed location to the documented expected destination. The institutional backend also estimates transition rarity from earlier reviewed movements, not a probability of theft or loss.

Environmental measurements are compared with institution-approved temperature and relative-humidity limits. No universal material threshold is implied. The review engine integrates observed condition severity, condition worsening, location disagreement, environmental excursion and learned visual feature differences. Missing observations remain null, and unknown condition is not interpreted as good condition. The current action priority is a transparent policy rule, not a learned damage probability: critical recorded condition receives highest priority, environmental and location conflicts are flagged, and incomplete or visual evidence calls for review. Staff allocate work and approve interventions.

An assigned action records rationale, owner, implementation evidence and a later inspection. The review logic requires a different staff identifier, different photo hash, and new evidence after implementation. Objective record checks can support location, condition or environmental resolution; other findings require explicit reviewer attestation. An unresolved finding can be reopened. These controls encourage independent review but do not authenticate a physical conservation outcome.

## 5. Longitudinal preservation model

The exploratory logistic model uses five normalized inputs x: severity, worsening from earlier condition, location disagreement, environmental excursion, and matched-capture mean patch distance. The score is sigmoid(b + sum(w_i x_i)). One complete snapshot per object is linked to a later observation 75–105 days after the snapshot, with different staff identifier and photo hash. The binary label is later staff-recorded condition worsening, not verified physical deterioration. Interventions and changes in exposure can confound this outcome. A frozen time cutoff separates training outcomes from later held-out snapshots; the current feasibility gate is 20 distinct training objects and 10 distinct held-out objects, with both outcomes represented in each. Compare against a fitted condition-only model and constant training prevalence. Brier score = mean((p_i-y_i)^2); lower is better. The software scores a new post-fit object only if the exploratory model beats both baselines and all inputs are complete. This is not proof of calibration or generalizability; larger external evaluation and uncertainty assessment are necessary.

## 6. Verification and evaluation plan

The repository documents earlier browser logic checks and eight Python evaluator tests. This edition adds five native tensor/shape tests and reruns ten shared stewardship callbacks; all fifteen passed in a JavaScript assertion harness, with the three portable stewardship modules matching browser sources. Mobile CI also completed nine unit tests and Android JavaScript bundling (run 46172412456); this is not an installable native APK or device inference test. These tests exercise numerical and workflow logic, not actual phone execution.

A controlled forecast fixture with 20 training and 10 held-out objects yielded Brier scores 0.0038163 (multimodal), 0.25 (condition-only), 0.25 (prevalence). Labels were deliberately derived from input features; this verifies the comparative implementation only and is not evidence of prediction accuracy in museums.

The external ArtInsight pilot [8] uses fixed 14 training paintings and six held-out paintings, specialist polygons and point annotations, DINOv2 patch representations versus RGB/texture and prevalence baselines. The code and runner are committed. The corrected external pilot completed, with macro average precision 0.499962 for DINOv2 versus 0.562471 for color/texture; the complete measured comparison follows in the evaluation addendum. Background patches are unannotated, not confirmed undamaged; restoration filler is not necessarily active deterioration. Smithsonian treatment case descriptions and Kress documentation [9–10] can support treatment case analysis; they do not constitute an authenticated 90-day forecasting cohort.

For inventory accountability, compare DIR-CSAF with existing staff procedures using identical evidence hashes, separate reviewers and independent blinded adjudication. Measure false positives, false negatives, abstentions, correct-fraction difference, paired time saved and object-clustered exploratory uncertainty. For preservation planning, compare expert-adjudicated urgent-case recall, precision and ranking gain at a predeclared review budget. Unknown labels must not be coded as negatives. For preservation outcomes, collect dated authorized inspections, environmental observations, movements and independent follow-up; evaluate forecasts on later distinct objects. An intervention-effectiveness study must separately address causal attribution, case mix and follow-up. A multi-institution study is needed before claims of broad transfer or scalability.

## 7. Deployment, limitations and next steps

The browser can be served as static files; the optional API supports authenticated institutional operation. The native app requires a custom build for ONNX Runtime. A GitHub Actions Android ARM64 preview build has been configured; a successfully built installable APK and on-device inference have not yet been confirmed. First use requires a verified model download, after which inference is designed to operate without connectivity. A phone test must exercise reference registration, offline image inference, reload persistence, movement, environmental exception, corrective action, independent follow-up and evidence export. The new SQLite workspace is single-device, not a shared system of record. Production use requires authorization, authentication, role enforcement, encryption and backup policies, access controls, restore testing, secure synchronization, capture standards and professional review. Neither institutional effectiveness nor preservation benefit is established at this stage.

## 8. Conclusion

DIR-CSAF implements a workflow that connects learned visual evidence, inventory reconciliation, preservation planning and corrective-action follow-up. Its contribution is the integration and accountable decision process, not a claim of first-ever AI recognition or risk management. The current evidence supports specific software mechanisms; authentic data, independent adjudication and operational evaluations are required to determine whether the framework measurably strengthens collections stewardship.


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

## References

1. American Alliance of Museums, Collections Stewardship Standards: https://www.aam-us.org/programs/ethics-standards-and-professional-practices/collections-stewardship-standards/
2. Metropolitan Museum of Art, Collection record 13630: https://www.metmuseum.org/art/collection/search/13630
3. Collections Trust, Spectrum: https://collectionstrust.org.uk/spectrum/
4. Smithsonian Office of Inspector General, collections management audit: https://www.si.edu/Content/OIG/Audits/2020/OIG-A-20-05.pdf
5. Oquab et al. (2023), DINOv2: Learning Robust Visual Features without Supervision: https://arxiv.org/abs/2304.07193
6. Xenova, dinov2-small model files: https://huggingface.co/Xenova/dinov2-small/tree/main/onnx
7. Microsoft, ONNX Runtime React Native: https://onnxruntime.ai/docs/get-started/with-javascript/react-native.html
8. ArtInsight Dataset (2025): https://doi.org/10.5281/zenodo.15640972
9. Smithsonian American Art Museum, Before and After Conservation: https://americanart.si.edu/art/conservation/before-after
10. Kress Paintings Conservation: https://www.kressconservation.org/conserved-artwork
11. DIR-CSAF implementation and documented evidence: https://github.com/falolatit-prog/dir-csaf ; docs/FRAMEWORK_DEMONSTRATION.md ; docs/EXTERNAL_CONSERVATION_EVALUATION.md ; mobile/src/StewardshipScreen.js ; mobile/src/nativeVision.js ; frontend/public/stewardship-loop.js ; frontend/public/preservation-learning.js .
