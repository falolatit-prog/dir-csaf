# DIR-CSAF: Data-Informed, Risk-Based Collections Stewardship and Accountability Framework

**Technical white paper | Implementation edition | November 2026**

## Abstract

DIR-CSAF integrates digital collection records, physical observations, photographic evidence, environmental measurements and fitted machine-learning models in a common stewardship workflow. A web workspace supports collection administration, discrepancy review and preservation actions; a React Native field application captures observations and synchronizes them to a persistent API. The framework separates advisory model outputs from authoritative human decisions and records evidence references and audit events. Thirteen synthetic engineering checks have been executed successfully on hash-verified repository files. These results establish the tested software behavior only, not institutional effectiveness, real-world recognition accuracy or reliable deterioration forecasts.

## 1. Purpose and scope

Collections staff must reconcile recorded inventory information with physical observations, maintain provenance, and allocate limited preservation resources. DIR-CSAF connects these activities in a single information system. It treats identity, location, custody, condition, environmental exposure and review outcomes as separate records. Agreement between records is not proof of physical identity; disagreement creates a case requiring human evaluation.

## 2. Architecture

The public website and operational dashboard are delivered as a Vercel-hosted static frontend with an allowlisted API proxy. The React Native/Expo application supports camera scanning, photograph capture, local inspection queues and HTTPS synchronization. A Python API persists records in SQLite. Docker Compose defines a private API network, persistent data volume and Caddy HTTPS gateway. Individual access tokens are stored as digests in a private registry and mapped to reader, field, reviewer and administrator roles.

Core entities are collection objects, observations, inspection details, discrepancy cases, evidence, photographic assets, environmental readings and limits, fitted models, preservation actions and audit events. Observations and sync receipts are written atomically. The client request identifier is bound to a canonical payload digest, and identical retries return the earlier receipt. The received image bytes and a normalized derivative are stored separately; SHA-256 digests document their integrity. Resizing in the client means the received bytes need not be the original camera file.

## 3. Workflow

1. Register the object and expected location with a source reference.
2. Record a physical inspection: scanned or entered identifier, location, observed condition, notes and evidence.
3. Transfer photographs over HTTPS and link the media receipt to the observation.
4. Open a discrepancy case if the observed location differs from the expected location.
5. Apply fitted model inference to documented photographs or normalized risk features.
6. Review candidate outputs and determine preservation actions.
7. Record decisions and evidence references in the audit trail.

The mobile queue can hold observations before network access is available. Synchronization is idempotent; failed transfers leave records queued. A case approval or recorded action verification is not an independent authentication of physical evidence.

## 4. AI methodology

### 4.1 Visual object recognition

The implemented classifier uses 192 normalized spatial RGB values (8 × 8 × 3) and 24 normalized color histogram bins (8 per channel), giving a 216-component vector. For each labeled object class, the mean feature vector is fitted from reference photographs. Candidates are ranked by root mean squared distance from the query vector to each class centroid. The classifier is supervised and learns class representatives; its fixed features are not a pretrained deep network. Average-hash Hamming distance is available as a separate non-learned matching baseline. Candidate ranking must not be treated as proof of object identity.

### 4.2 Photographic condition-change classification

For two photographs assigned to the same object, the feature representation is the componentwise absolute difference between their vectors. A centroid classifier is fitted on independently labeled changed/unchanged pairs. The output is an advisory ranking. Lighting, background, scale, pose and camera characteristics can confound the classifier; standardized capture and expert annotation are essential.

### 4.3 Predictive preservation risk

A regularized logistic regression is fitted to binary outcomes defined over an explicitly supplied horizon in days. Inputs are normalized condition severity, environmental exposure, documentation gap and unresolved discrepancy. The model score is sigmoid(b + sum(w_i x_i)). Fitted weights and per-feature contributions support inspection of the decision. Inputs must be defined consistently before training. Scores remain unvalidated and are not calibrated probabilities of deterioration.

Environmental observations record temperature, relative humidity, location and timestamp. Administrators configure location-specific limits; readings outside those limits are flagged. The environmental limit check is deterministic, not AI, and no universal conservation threshold is assumed.

### 4.4 Evaluation and decision controls

Models are stored with version identifiers and source descriptions. Evaluation reports sample count, correct predictions, accuracy and confusion counts; exact reuse of training photo identifiers or risk feature hashes is rejected. This is not a guarantee of collection-level or temporal independence. Human approval is separate from inference. Preservation actions use a constrained status workflow, and the baseline capacity planner ranks by score without automatically executing treatments.

## 5. Technical verification

The local verification record documents six passing backend checks and seven passing JavaScript checks, with exact source and test Git blob hashes. Backend fixtures exercise synthetic recognition, condition change, risk ordering, environmental limit handling, photo rejection, duplicate submission and access roles. JavaScript tests cover allowlisted routes, bearer-token handling, HTTPS-only backend routing and offline queue behavior.

The small synthetic fixtures demonstrate software mechanics, not representative field performance. No institutional data, expert ratings, production security assessment, native-device verification or final deployment results are claimed in this edition.

## 6. Operational and evaluation boundaries

The single-institution deployment is not a multi-tenant security architecture. The local mobile queue is not encrypted by the application. The database audit table is append-oriented at application level, not cryptographically immutable. External evidence references can be inaccurate or fabricated. The system requires institutional access authorization, controlled evidence collection, appropriate data retention, managed devices, backups, operational review and independently labeled datasets before reliance on real collection decisions.

A field evaluation should partition photographs by capture session and objects where applicable, measure top-k retrieval and false matching, assess sensitivity and specificity of condition-change classification, and evaluate time-separated deterioration outcomes with calibration and uncertainty measures. Comparisons should include deterministic baselines and conservator judgment. No accuracy target or improvement claim is made without measured evidence.

## 7. Conclusion

DIR-CSAF provides an integrated implementation of evidence-centered collections stewardship, connecting mobile field observations to a web workspace and fitted model workflows. The architecture is designed to support transparent, risk-informed human decisions. The current evidence supports the tested engineering mechanisms; stronger claims require representative datasets, independent professional evaluation and operational deployment verification.

## Implementation references

- Backend: backend/dircsaf.py, backend/stewardship.py, backend/sync.py, backend/extensions.py, backend/intelligence.py, backend/access.py and backend/server.py.
- Web: frontend/public/index.html, frontend/public/welcome.html, frontend/public/app.js and frontend/api/.
- Mobile: mobile/App.js, mobile/src/queue.cjs, mobile/eas.json.
- Verification: docs/LOCAL_VERIFICATION_2026-11-27.md.
- Deployment: docs/DEPLOYMENT.md.
