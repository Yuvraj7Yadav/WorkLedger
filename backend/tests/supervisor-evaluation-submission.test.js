const assert = require("assert");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const User = require("../models/User");
const Agreement = require("../models/Agreement");
const Evaluation = require("../models/Evaluation");
const AuditEntry = require("../models/AuditEntry");
const Rubric = require("../models/Rubric");
const { authorize } = require("../middleware/auth");
const {
    submitEvaluation,
    getSupervisorEvaluations,
    getAgreementEvaluations
} = require("../controllers/evaluationController");
const { generateToken } = require("../utils/jwt");

function createMockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
}

async function runUnitTests() {
    console.log("=== Part 1: Unit & Controller Tests (Supervisor Evaluation Submission) ===");

    // 1. RBAC middleware for GET /api/evaluations/supervisor
    const mw = authorize("INDUSTRY_SUPERVISOR");
    {
        let passed = false;
        const res = createMockRes();
        mw({ user: { role: "INDUSTRY_SUPERVISOR" } }, res, () => { passed = true; });
        assert.strictEqual(passed, true, "INDUSTRY_SUPERVISOR must be allowed");
    }
    for (const deniedRole of ["STUDENT", "EMPLOYER_ADMIN", "FACULTY_SUPERVISOR", "INTERNSHIP_COORDINATOR", "HOD", "DEAN"]) {
        let passed = false;
        const res = createMockRes();
        mw({ user: { role: deniedRole } }, res, () => { passed = true; });
        assert.strictEqual(passed, false, `${deniedRole} must be denied`);
        assert.strictEqual(res.statusCode, 403);
    }
    console.log("  [PASS] RBAC middleware allows INDUSTRY_SUPERVISOR and rejects unauthorized roles");

    // 2. Controller validation and duplicate submission protection (mocked Mongoose methods)
    const origAgreementFindById = Agreement.findById;
    const origAgreementFind = Agreement.find;
    const origEvaluationFindOne = Evaluation.findOne;
    const origEvaluationFindById = Evaluation.findById;
    const origEvaluationFind = Evaluation.find;
    const origEvaluationCreate = Evaluation.create;
    const origAuditCreate = AuditEntry.create;
    const origRubricFindOne = Rubric.findOne;

    try {
        const supId = new mongoose.Types.ObjectId();
        const otherSupId = new mongoose.Types.ObjectId();
        const studentId = new mongoose.Types.ObjectId();
        const agreementId = new mongoose.Types.ObjectId();
        const rubricId = new mongoose.Types.ObjectId();

        // Missing/empty score -> 400
        {
            const res = createMockRes();
            await submitEvaluation(
                { user: { _id: supId, role: "INDUSTRY_SUPERVISOR" }, body: { agreementId: agreementId.toString(), score: "" } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }

        // Out-of-range score -> 400
        Agreement.findById = async () => ({
            _id: agreementId,
            studentId,
            industrySupervisorId: supId
        });
        {
            const res = createMockRes();
            await submitEvaluation(
                { user: { _id: supId, role: "INDUSTRY_SUPERVISOR" }, body: { agreementId: agreementId.toString(), score: 120 } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }

        // Unauthorized industry supervisor -> 403
        {
            const res = createMockRes();
            await submitEvaluation(
                { user: { _id: otherSupId, role: "INDUSTRY_SUPERVISOR" }, body: { agreementId: agreementId.toString(), score: 85 } },
                res
            );
            assert.strictEqual(res.statusCode, 403);
        }

        // Duplicate submission when COMPLETED already exists -> 409 without AuditEntry creation
        Rubric.findOne = async () => ({ _id: rubricId, isActive: true });
        let auditCalls = 0;
        let createCalls = 0;
        AuditEntry.create = async () => { auditCalls++; };
        Evaluation.create = async (doc) => {
            createCalls++;
            return { _id: new mongoose.Types.ObjectId(), ...doc };
        };
        Evaluation.findOne = async () => ({
            _id: new mongoose.Types.ObjectId(),
            agreementId,
            evaluatorId: supId,
            score: 85,
            remarks: "good",
            status: "COMPLETED"
        });
        {
            const res = createMockRes();
            await submitEvaluation(
                {
                    user: { _id: supId, role: "INDUSTRY_SUPERVISOR" },
                    body: { agreementId: agreementId.toString(), score: 90, remarks: "retry", status: "COMPLETED" }
                },
                res
            );
            assert.strictEqual(res.statusCode, 409);
            assert.strictEqual(res.body.success, false);
            assert.match(res.body.message, /already been submitted/i);
            assert.strictEqual(auditCalls, 0);
            assert.strictEqual(createCalls, 0);
        }

        // Initial submission succeeds with 200 and creates 1 Evaluation + 1 AuditEntry
        Evaluation.findOne = async () => null;
        Evaluation.findById = () => ({
            populate: function () { return this; },
            then: undefined
        });
        // Support chained populate().then / await
        Evaluation.findById = (id) => {
            const doc = { _id: id, agreementId, evaluatorId: supId, score: 88, remarks: "Solid work", status: "COMPLETED" };
            const chain = {
                populate() { return chain; },
                then(resolve) { return Promise.resolve(doc).then(resolve); }
            };
            return chain;
        };
        {
            const res = createMockRes();
            await submitEvaluation(
                {
                    user: { _id: supId, role: "INDUSTRY_SUPERVISOR" },
                    body: { agreementId: agreementId.toString(), score: 88, remarks: "Solid work", status: "COMPLETED" }
                },
                res
            );
            assert.strictEqual(res.statusCode, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(createCalls, 1);
            assert.strictEqual(auditCalls, 1);
        }

        // getSupervisorEvaluations rejects non-industry role with 403
        {
            const res = createMockRes();
            await getSupervisorEvaluations({ user: { _id: supId, role: "FACULTY_SUPERVISOR" } }, res);
            assert.strictEqual(res.statusCode, 403);
        }

        console.log("  [PASS] Controller validation, 409 duplicate guard, 200 submission, and audit invariants verified");
    } finally {
        Agreement.findById = origAgreementFindById;
        Agreement.find = origAgreementFind;
        Evaluation.findOne = origEvaluationFindOne;
        Evaluation.findById = origEvaluationFindById;
        Evaluation.find = origEvaluationFind;
        Evaluation.create = origEvaluationCreate;
        AuditEntry.create = origAuditCreate;
        Rubric.findOne = origRubricFindOne;
    }
}

async function runLiveProbes() {
    console.log("=== Part 2: Non-Destructive Live HTTP Probes (Ramesh Gupta & Saanvi Singh) ===");
    const baseUrl = "http://localhost:5000";
    try {
        const health = await fetch(`${baseUrl}/api/health`);
        if (!health.ok) {
            console.log("  [SKIP] Live backend not healthy; skipping HTTP probes.");
            return;
        }
    } catch {
        console.log("  [SKIP] Live backend not running on :5000; skipping HTTP probes.");
        return;
    }

    const ramesh = await User.findOne({ uid: "INS-000010", role: "INDUSTRY_SUPERVISOR" }).lean();
    const otherSup = await User.findOne({ email: "qa.supervisor.e2e.20261202@example.com", role: "INDUSTRY_SUPERVISOR" }).lean();
    const coord = await User.findOne({ role: "INTERNSHIP_COORDINATOR" }).lean();
    const saanvi = await User.findOne({ email: "ssaanvi385@gmail.com" }).lean();

    if (!ramesh || !saanvi) {
        console.log("  [SKIP] Required users (INS-000010 or Saanvi Singh) not present in DB.");
        return;
    }

    const saanviAgr = await Agreement.findOne({ studentId: saanvi._id, industrySupervisorId: ramesh._id }).lean();
    assert.ok(saanviAgr, "Saanvi Singh agreement assigned to Dr. Ramesh Gupta must exist");

    const rameshToken = generateToken(ramesh);
    const hRamesh = { Authorization: `Bearer ${rameshToken}`, "Content-Type": "application/json" };

    // 1. GET /api/evaluations/supervisor returns Saanvi's persisted evaluation for Ramesh
    const supRes = await fetch(`${baseUrl}/api/evaluations/supervisor`, { headers: hRamesh });
    assert.strictEqual(supRes.status, 200);
    const supBody = await supRes.json();
    assert.strictEqual(supBody.success, true);
    const found = (supBody.evaluations || []).find((e) => String(e.agreementId?._id || e.agreementId) === String(saanviAgr._id));
    assert.ok(found, "Persisted evaluation for Saanvi Singh must appear in GET /api/evaluations/supervisor");
    assert.strictEqual(found.score, 85);
    assert.strictEqual(found.remarks, "good");
    assert.strictEqual(found.status, "COMPLETED");

    // 2. Duplicate POST /api/evaluations for Saanvi's agreement returns 409 Conflict cleanly
    const dupRes = await fetch(`${baseUrl}/api/evaluations`, {
        method: "POST",
        headers: hRamesh,
        body: JSON.stringify({
            agreementId: String(saanviAgr._id),
            score: 85,
            remarks: "duplicate check",
            status: "COMPLETED"
        })
    });
    assert.strictEqual(dupRes.status, 409, "Repeated POST for already-completed evaluation must return 409 Conflict");
    const dupBody = await dupRes.json();
    assert.strictEqual(dupBody.success, false);

    // 3. Coordinator rejected on /api/evaluations/supervisor (403)
    if (coord) {
        const coordRes = await fetch(`${baseUrl}/api/evaluations/supervisor`, {
            headers: { Authorization: `Bearer ${generateToken(coord)}` }
        });
        assert.strictEqual(coordRes.status, 403);
    }

    // 4. Unrelated Industry Supervisor cannot see Saanvi's evaluation or submit on her agreement
    if (otherSup) {
        const hOther = { Authorization: `Bearer ${generateToken(otherSup)}`, "Content-Type": "application/json" };
        const otherSupRes = await fetch(`${baseUrl}/api/evaluations/supervisor`, { headers: hOther });
        assert.strictEqual(otherSupRes.status, 200);
        const otherBody = await otherSupRes.json();
        const leaked = (otherBody.evaluations || []).some((e) => String(e.agreementId?._id || e.agreementId) === String(saanviAgr._id));
        assert.strictEqual(leaked, false, "Unrelated Industry Supervisor must not see Saanvi evaluation");

        const otherPost = await fetch(`${baseUrl}/api/evaluations`, {
            method: "POST",
            headers: hOther,
            body: JSON.stringify({ agreementId: String(saanviAgr._id), score: 50, remarks: "unauth", status: "COMPLETED" })
        });
        assert.strictEqual(otherPost.status, 403, "Unrelated Industry Supervisor must get 403 on Saanvi agreement");
    }

    console.log("  [PASS] Live HTTP persistence, 409 duplicate protection, and supervisor isolation verified");
}

(async () => {
    await runUnitTests();
    if (process.env.MONGODB_URI) {
        await mongoose.connect(process.env.MONGODB_URI);
        try {
            await runLiveProbes();
        } finally {
            await mongoose.disconnect();
        }
    }
    console.log("ALL SUPERVISOR EVALUATION SUBMISSION TESTS PASSED.");
})().catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
});
