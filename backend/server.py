"""Small local JSON API; use a reverse proxy and authentication before any deployment."""
import json
import os
import hmac
import threading
import accounts
import pilot_enquiries as pilot
import visitor_collections as vc
import visitor_recovery as recovery
from pathlib import Path
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse
from dircsaf import connect, add_object, observe, list_cases, review_case, risk_baseline, audit_events
from intelligence import image_signature, match_images, train_risk_model, predict_risk, rank_preservation_actions
from sync import submit_observation
from access import authenticate, permitted
import extensions as ext
import learned_vision as vision
import temporal_risk as preservation_risk
import movement_intelligence as movement
import hashlib
from stewardship import initialize, add_evidence, save_assessment, create_action, transition_action, dashboard, list_objects, list_actions

DB_PATH = os.environ.get("DIRCSAF_DB", "dircsaf.db")

class Handler(BaseHTTPRequestHandler):
    def respond(self, code, data):
        # JSON responses are never cached by shared proxies.
        body = json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def dispatch(self, method):
        path = urlparse(self.path).path
        if path == "/pilot/enquiry":
            if method != "POST": return self.respond(405,{"error":"method not allowed"})
            if os.environ.get("DIRCSAF_MODE")!="production": return self.respond(503,{"error":"Pilot enquiries not configured"})
            length=int(self.headers.get("Content-Length","0"))
            if not 0 <= length <= 12000: return self.respond(413,{"error":"payload too large"})
            payload=json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(payload,dict): return self.respond(400,{"error":"JSON object required"})
            try: return self.respond(201,pilot.submit(DB_PATH,payload))
            except pilot.RateLimited: return self.respond(429,{"error":"Too many enquiries; please try later"})
        if path in ("/visitor/recovery/verify/start","/visitor/recovery/verify/finish","/visitor/recovery/recover/start","/visitor/recovery/recover/finish"):
            if method != "POST":
                return self.respond(405,{"error":"method not allowed"})
            if os.environ.get("DIRCSAF_MODE") != "production":
                return self.respond(503,{"error":"Email recovery not configured"})
            length=int(self.headers.get("Content-Length","0"))
            if not 0 <= length <= 4096:
                return self.respond(413,{"error":"payload too large"})
            payload=json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(payload,dict):
                return self.respond(400,{"error":"JSON object required"})
            auth=self.headers.get("Authorization","")
            token=auth[7:] if auth.startswith("Bearer ") else None
            purpose,action=path.split("/")[-2:]
            try:
                if action=="start":
                    return self.respond(200,recovery.start(purpose,payload.get("email"),token))
                return self.respond(200,recovery.finish(purpose,payload.get("challenge"),payload.get("code"),token))
            except vc.Unauthorized:
                return self.respond(401,{"error":"Visitor registration required"})
            except recovery.MailUnavailable:
                return self.respond(503,{"error":"Email recovery is not available"})
            except accounts.RateLimited:
                return self.respond(429,{"error":"Too many email requests; try again later"})
        if path == "/visitor/workspace" or path.startswith("/visitor/collection/"):
            if method != "POST":
                return self.respond(405, {"error":"method not allowed"})
            if os.environ.get("DIRCSAF_MODE") != "production":
                return self.respond(503, {"error":"Visitor collection service not configured"})
            length=int(self.headers.get("Content-Length","0"))
            if not 0 <= length <= 800000:
                return self.respond(413, {"error":"payload too large"})
            payload=json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(payload,dict):
                return self.respond(400, {"error":"JSON object required"})
            auth=self.headers.get("Authorization","")
            token=auth[7:] if auth.startswith("Bearer ") else None
            try:
                if path == "/visitor/workspace":
                    return self.respond(200,vc.create(payload.get("email"),payload.get("consent"),token))
                if path in ("/visitor/collection/forget","/visitor/collection/forget_all"):
                    return self.respond(200,vc.sign_out(token,path.endswith("forget_all")))
                return self.respond(200,vc.operate(token,path.removeprefix("/visitor/collection/"),payload))
            except vc.Unauthorized:
                return self.respond(401,{"error":"Visitor registration required"})
            except vc.Conflict as e:
                return self.respond(409,{"error":str(e)})
            except accounts.RateLimited:
                return self.respond(429,{"error":"Too many attempts. Try again later."})
        if path in ("/visitor/register", "/auth/login", "/auth/logout"):
            if method != "POST":
                return self.respond(405, {"error":"method not allowed"})
            if os.environ.get("DIRCSAF_MODE") != "production":
                return self.respond(503, {"error":"Account service not configured"})
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 <= length <= 4096:
                return self.respond(413, {"error":"payload too large"})
            payload = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(payload, dict):
                return self.respond(400, {"error":"JSON object required"})
            try:
                if path == "/visitor/register":
                    if payload.get("consent") is not True:
                        return self.respond(400, {"error":"Visitor registration consent required"})
                    return self.respond(200, accounts.register_visitor(payload.get("email")))
                if path == "/auth/login":
                    result = accounts.login(payload.get("email"), payload.get("password"))
                    return self.respond(200, result) if result else self.respond(401, {"error":"Invalid email or password"})
                header = self.headers.get("Authorization", "")
                token = header[7:] if header.startswith("Bearer ") else ""
                return self.respond(200, accounts.logout(token))
            except accounts.RateLimited:
                return self.respond(429, {"error":"Too many attempts. Try again later."})
        principal=authenticate(self.headers.get("Authorization",""))
        if principal is None:
            return self.respond(401, {"error":"authentication required"})
        actor,role=principal
        if path == "/pilot/enquiries":
            if method!="GET" or role!="admin": return self.respond(403,{"error":"insufficient permission"})
            return self.respond(200,pilot.list_enquiries(DB_PATH))
        if path == "/visitor/stats":
            if method != "GET" or role != "admin":
                return self.respond(403, {"error":"insufficient permission"})
            return self.respond(200, accounts.visitor_stats())
        production=os.environ.get("DIRCSAF_MODE")=="production"
        if not permitted(role,method,path):
            return self.respond(403, {"error":"insufficient permission"})
        if production and path.startswith(("/vision/","/models/","/assessments")):
            return self.respond(404, {"error":"use persisted AI workflows"})
        payload = {}
        if method == "POST":
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 1000000:
                return self.respond(413, {"error":"payload too large"})
            payload = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(payload, dict):
                return self.respond(400, {"error":"JSON object required"})
        if method == "POST" and path == "/vision/signature":
            return self.respond(200, {"signature":image_signature(payload["pixels"],payload["width"],payload["height"])})
        if method == "POST" and path == "/vision/match":
            return self.respond(200, match_images(payload["query_signature"],payload["references"],payload.get("limit",5)))
        if method == "POST" and path == "/models/risk/train":
            return self.respond(200, train_risk_model(payload["examples"]))
        if method == "POST" and path == "/models/risk/predict":
            return self.respond(200, predict_risk(payload["model"],payload["features"]))
        if method == "POST" and path == "/preservation/plan":
            return self.respond(200, rank_preservation_actions(payload["items"],payload["capacity"]))
        with closing(connect(DB_PATH)) as db:
            initialize(db)
            ext.initialize_extensions(db)
            vision.initialize(db)
            preservation_risk.initialize(db)
            movement.initialize(db)
            if method=='GET' and path=='/ai/movement/records':
                return self.respond(200,movement.records(db))
            if method=='POST' and path=='/ai/movement/record':
                return self.respond(201,movement.record(db,payload,actor))
            if method=='POST' and path=='/ai/movement/reconcile':
                return self.respond(200,movement.reconcile(db,payload,actor))
            if method=='GET' and path=='/ai/preservation/records':
                return self.respond(200,preservation_risk.records(db))
            if method=='POST' and path=='/ai/preservation/snapshot':
                return self.respond(200,preservation_risk.capture(db,payload,actor))
            if method=='POST' and path=='/ai/preservation/outcome':
                return self.respond(201,preservation_risk.outcome(db,payload,actor))
            if method=='POST' and path=='/ai/preservation/fit':
                return self.respond(200,preservation_risk.fit(db,payload,actor))
            if method=='POST' and path=='/ai/preservation/predict':
                return self.respond(200,preservation_risk.predict(db,payload,actor))
            if method=='POST' and path=='/ai/vision/reference':
                return self.respond(201,vision.approve_reference(db,payload,actor))
            if method=='POST' and path=='/ai/vision/recognize':
                return self.respond(200,vision.recognize(db,payload,actor))
            if method=='POST' and path=='/ai/vision/change':
                return self.respond(200,vision.change(db,payload,actor))
            if method=='GET' and path=='/ai/vision/findings':
                return self.respond(200,vision.findings(db))
            if method=="GET" and path=="/me":
                return self.respond(200,{"id":actor,"role":role})
            if method=="GET" and path=="/catalog":
                return self.respond(200,ext.catalog(db))
            if method=="GET" and path.startswith("/photo-content/"):
                return self.respond(200,ext.photo_content(db,path.split("/")[2]))
            if method=="GET" and path.startswith("/photos/"):
                return self.respond(200,ext.photo_list(db,path.split("/")[2]))
            if method=="POST" and path=="/photos":
                return self.respond(201,ext.upload_photo(db,payload,actor))
            if method=="GET" and path=="/environment":
                return self.respond(200,ext.environment(db))
            if method=="POST" and path=="/environment/limits":
                return self.respond(201,ext.set_environment_limits(db,payload,actor))
            if method=="POST" and path=="/environment":
                return self.respond(201,ext.record_environment(db,payload,actor))
            if method=="GET" and path=="/ai/models":
                return self.respond(200,ext.models(db))
            if method=="POST" and path=="/ai/train":
                return self.respond(201,ext.train(db,payload,actor))
            if method=="POST" and path=="/ai/evaluate":
                return self.respond(200,ext.evaluate(db,payload,actor))
            if method=="POST" and path=="/ai/predict":
                return self.respond(200,ext.predict(db,payload,actor))
            if production:
                if path=="/observations/sync":
                    payload["client_id"]=hashlib.sha256((actor+"\0"+payload["client_id"]).encode()).hexdigest()
                for key in ("observer","reviewer","actor"):
                    if key in payload: payload[key]=actor
            if method=="GET" and path=="/inspections":
                from sync import initialize as initialize_sync
                initialize_sync(db)
                return self.respond(200,[dict(r) for r in db.execute("SELECT o.*,i.condition,i.notes,i.photo_id FROM observations o LEFT JOIN inspection_details i ON o.id=i.observation_id ORDER BY observed_at DESC LIMIT 100")])
            if method == "GET" and path == "/dashboard":
                return self.respond(200, dashboard(db))
            if method == "GET" and path == "/objects":
                return self.respond(200, list_objects(db))
            if method == "GET" and path == "/actions":
                return self.respond(200, list_actions(db))
            if method == "POST" and path == "/evidence":
                return self.respond(201, add_evidence(db,payload["object_id"],payload["kind"],payload["reference"],payload["actor"],payload.get("sha256")))
            if method == "POST" and path == "/assessments":
                return self.respond(201, save_assessment(db,payload["object_id"],payload["method"],payload["model_version"],payload["inputs"],payload["result"]))
            if method == "POST" and path == "/actions":
                return self.respond(201, create_action(db,payload["object_id"],payload["title"],payload["rationale"],payload["priority"]))
            if method == "POST" and path.startswith("/actions/") and path.endswith("/transition"):
                return self.respond(200, transition_action(db,path.split("/")[2],payload["actor"],payload["status"],payload.get("evidence_ref")))
            if method == "GET" and path == "/health":
                return self.respond(200, {"status":"ok","service":"dir-csaf"})
            if method == "POST" and path == "/objects":
                return self.respond(201, add_object(db, payload))
            if method == "POST" and path == "/observations/sync":
                return self.respond(201, submit_observation(db,payload))
            if method == "POST" and path == "/observations":
                return self.respond(201, observe(db, payload["object_id"], payload["observed_location"], payload["observer"], payload["evidence_ref"]))
            if method == "GET" and path == "/cases":
                return self.respond(200, list_cases(db))
            if method == "POST" and path.startswith("/cases/") and path.endswith("/review"):
                case_id = path.split("/")[2]
                return self.respond(200, review_case(db, case_id, payload["reviewer"], payload["decision"], payload["evidence_ref"]))
            if method == "GET" and path.startswith("/risk/"):
                return self.respond(200, risk_baseline(db, path.split("/")[2]))
            if method == "GET" and path == "/audit":
                return self.respond(200, audit_events(db))
        return self.respond(404, {"error":"route not found"})

    def do_GET(self):
        if urlparse(self.path).path == "/":
            file = Path(__file__).resolve().parent.parent / "web" / "index.html"
            if file.exists():
                body=file.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type","text/html; charset=utf-8")
                self.send_header("Content-Security-Policy","default-src 'self'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline' 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'")
                self.send_header("Content-Length",str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
        self.safe_dispatch("GET")

    def do_GET_old(self):
        self.safe_dispatch("GET")

    def do_POST(self):
        self.safe_dispatch("POST")

    def safe_dispatch(self, method):
        try:
            self.dispatch(method)
        except vision.VisionUnavailable as e:
            self.respond(503, {'error':str(e)})
        except (KeyError, ValueError, json.JSONDecodeError) as e:
            self.respond(400, {"error":str(e)})
        except LookupError as e:
            self.respond(404, {"error":str(e)})
        except Exception as e:
            if isinstance(e, __import__("sqlite3").IntegrityError):
                self.respond(409, {"error":"record already exists or violates data integrity"})
            else:
                self.respond(500, {"error":"internal error"})

if __name__ == "__main__":
    if os.environ.get("DIRCSAF_MODE")!="production" and len(os.environ.get("DIRCSAF_DEV_TOKEN","")) < 24:
        raise SystemExit("Set DIRCSAF_DEV_TOKEN to a random string of at least 24 characters")
    if os.environ.get("DIRCSAF_MODE")=="production" and not Path(os.environ.get("DIRCSAF_USERS_FILE","/nonexistent")).is_file():
        raise SystemExit("Provision the private user registry before starting production mode")
    print("DIR-CSAF API listening",flush=True)
    httpd=ThreadingHTTPServer((os.environ.get("DIRCSAF_BIND","127.0.0.1"), int(os.environ.get("PORT","8765"))), Handler)
    stop=threading.Event()
    if os.environ.get("DIRCSAF_MODE")=="production":
        threading.Thread(target=pilot.run_delivery,args=(DB_PATH,stop),daemon=True,name="pilot-email").start()
    try:
        httpd.serve_forever()
    finally:
        stop.set()
        httpd.server_close()
