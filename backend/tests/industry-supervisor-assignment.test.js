const assert = require("assert");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const User = require("../models/User");
const Agreement = require("../models/Agreement");
const AuditEntry = require("../models/AuditEntry");
const { authorize } = require("../middleware/auth");
const { generateToken } = require("../utils/jwt");
const {
    getIndustrySupervisors,
    assignIndustrySupervisor
} = require("../controllers/institutionalController");
const {
    buildIndustrySupervisorAgreementQuery,
    isIndustrySupervisorAuthorizedForAgreement
} = require("../utils/supervisorScope");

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
    console.log("=== Part 1: Unit & Controller Tests (Industry Supervisor Assignment) ===");

    // 1. RBAC middleware check
    const mw = authorize("INTERNSHIP_COORDINATOR");
    {
        let passed = false;
        const res = createMockRes();
        mw({ user: { role: "INTERNSHIP_COORDINATOR" } }, res, () => { passed = true; });
        assert.strictEqual(passed, true, "INTERNSHIP_COORDINATOR must be allowed");
    }
    for (const deniedRole of ["STUDENT", "EMPLOYER_ADMIN", "INDUSTRY_SUPERVISOR", "FACULTY_SUPERVISOR", "HOD", "DEAN"]) {
        let passed = false;
        const res = createMockRes();
        mw({ user: { role: deniedRole } }, res, () => { passed = true; });
        assert.strictEqual(passed, false, `${deniedRole} must be denied`);
        assert.strictEqual(res.statusCode, 403);
    }
    console.log("  [PASS] RBAC middleware allows INTERNSHIP_COORDINATOR and rejects 6 unauthorized roles");

    // 2. supervisorScope preservation checks
    {
        const rameshId = new mongoose.Types.ObjectId();
        const otherSupId = new mongoose.Types.ObjectId();
        const empId = new mongoose.Types.ObjectId();
        const agrAssigned = { _id: new mongoose.Types.ObjectId(), employerId: empId, industrySupervisorId: rameshId };

        assert.strictEqual(
            isIndustrySupervisorAuthorizedForAgreement({ _id: rameshId, employerId: null }, agrAssigned),
            true,
            "Assigned supervisor must be authorized"
        );
        assert.strictEqual(
            isIndustrySupervisorAuthorizedForAgreement({ _id: otherSupId, employerId: empId }, agrAssigned),
            false,
            "Unrelated supervisor (even same employer) must NOT override explicit industrySupervisorId"
        );
        const query = buildIndustrySupervisorAgreementQuery({ _id: rameshId, employerId: null });
        assert.deepStrictEqual(query, { $or: [{ industrySupervisorId: rameshId }] });
    }
    console.log("  [PASS] supervisorScope isolation preserved");

    // 3. Input validation & stateful controller checks
    const origAgrFindById = Agreement.findById;
    const origUserFindById = User.findById;
    const origUserFind = User.find;
    const origAuditCreate = AuditEntry.create;

    try {
        const coordId = new mongoose.Types.ObjectId();
        const agrId = new mongoose.Types.ObjectId();
        const facultyId = new mongoose.Types.ObjectId();
        const supAId = new mongoose.Types.ObjectId();
        const supBId = new mongoose.Types.ObjectId();
        const studentId = new mongoose.Types.ObjectId();
        const employerId = new mongoose.Types.ObjectId();

        // Missing body param -> 400
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: {} },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }

        // Malformed IDs -> 400
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: "bad-id" }, body: { industrySupervisorId: supAId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: "bad-sup-id" } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }

        // Agreement not found -> 404
        Agreement.findById = () => null;
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supAId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 404);
        }

        // Non-EXECUTED agreement -> 400
        for (const badStatus of ["DRAFT", "PENDING_SIGNATURE", "CANCELLED"]) {
            Agreement.findById = () => ({ _id: agrId, status: badStatus, facultySupervisorId: facultyId });
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supAId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 400, `Status ${badStatus} must be rejected`);
        }

        // Non-existent user -> 404
        Agreement.findById = () => ({ _id: agrId, status: "EXECUTED", facultySupervisorId: facultyId });
        User.findById = () => null;
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supAId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 404);
        }

        // Non-INDUSTRY_SUPERVISOR role -> 400
        User.findById = () => ({ _id: facultyId, name: "Faculty", role: "FACULTY_SUPERVISOR", isActive: true, accountStatus: "ACTIVE" });
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: facultyId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }

        // Inactive or suspended INDUSTRY_SUPERVISOR -> 400
        User.findById = () => ({ _id: supAId, name: "Inactive Sup", role: "INDUSTRY_SUPERVISOR", isActive: false, accountStatus: "ACTIVE" });
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supAId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }
        User.findById = () => ({ _id: supAId, name: "Suspended Sup", role: "INDUSTRY_SUPERVISOR", isActive: true, accountStatus: "SUSPENDED" });
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supAId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }

        // Duplicate same-supervisor assignment -> 409
        const auditLogs = [];
        const agrState = {
            _id: agrId,
            status: "EXECUTED",
            studentId,
            employerId,
            facultySupervisorId: facultyId,
            industrySupervisorId: null,
            async save() { return this; }
        };
        Agreement.findById = (idArg) => {
            if (idArg === agrId.toString() || idArg.toString() === agrId.toString()) {
                const buildPopulated = () => ({
                    _id: agrState._id,
                    status: agrState.status,
                    studentId: { _id: studentId, name: "QA Student" },
                    employerId: { _id: employerId, organisationName: "QA Org" },
                    facultySupervisorId: { _id: facultyId, name: "Shreya Rawat" },
                    industrySupervisorId: agrState.industrySupervisorId
                        ? {
                              _id: agrState.industrySupervisorId,
                              name: agrState.industrySupervisorId.toString() === supBId.toString() ? "Sup B" : "Sup A"
                          }
                        : null
                });
                const populateQuery = {
                    populate() { return this; },
                    then(resolve, reject) {
                        return Promise.resolve(buildPopulated()).then(resolve, reject);
                    }
                };
                agrState.populate = () => populateQuery;
                return agrState;
            }
            return null;
        };
        AuditEntry.create = async (entry) => {
            auditLogs.push(entry);
            return entry;
        };

        // Assign Sup A -> 200
        User.findById = () => ({ _id: supAId, name: "Sup A", uid: "INS-A", role: "INDUSTRY_SUPERVISOR", isActive: true, accountStatus: "ACTIVE" });
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supAId.toString() }, ip: "127.0.0.1" },
                res
            );
            assert.strictEqual(res.statusCode, 200);
            assert.strictEqual(agrState.industrySupervisorId.toString(), supAId.toString());
            assert.strictEqual(agrState.facultySupervisorId.toString(), facultyId.toString(), "Faculty supervisor must remain unchanged");
            assert.strictEqual(auditLogs.length, 1);
            assert.strictEqual(auditLogs[0].action, "INDUSTRY_SUPERVISOR_ASSIGNED");
        }

        // Duplicate assign Sup A -> 409 (no extra audit log)
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supAId.toString() } },
                res
            );
            assert.strictEqual(res.statusCode, 409);
            assert.strictEqual(auditLogs.length, 1);
        }

        // Reassign Sup A -> Sup B -> 200
        User.findById = () => ({ _id: supBId, name: "Sup B", uid: "INS-B", role: "INDUSTRY_SUPERVISOR", isActive: true, accountStatus: "ACTIVE" });
        {
            const res = createMockRes();
            await assignIndustrySupervisor(
                { user: { _id: coordId, role: "INTERNSHIP_COORDINATOR" }, params: { id: agrId.toString() }, body: { industrySupervisorId: supBId.toString() }, ip: "127.0.0.1" },
                res
            );
            assert.strictEqual(res.statusCode, 200);
            assert.strictEqual(agrState.industrySupervisorId.toString(), supBId.toString());
            assert.strictEqual(agrState.facultySupervisorId.toString(), facultyId.toString());
            assert.strictEqual(auditLogs.length, 2);
            assert.strictEqual(auditLogs[1].details.previousIndustrySupervisorId.toString(), supAId.toString());
            assert.strictEqual(auditLogs[1].details.assignedIndustrySupervisorId.toString(), supBId.toString());
        }

        // getIndustrySupervisors filtering check
        let capturedQuery = null;
        User.find = (q) => {
            capturedQuery = q;
            return {
                select() { return this; },
                populate() { return this; },
                sort() { return this; },
                lean: async () => [{ _id: supAId, name: "Sup A", role: "INDUSTRY_SUPERVISOR", isActive: true }]
            };
        };
        {
            const res = createMockRes();
            await getIndustrySupervisors({ user: { role: "INTERNSHIP_COORDINATOR" } }, res);
            assert.strictEqual(res.statusCode, 200);
            assert.strictEqual(capturedQuery.role, "INDUSTRY_SUPERVISOR");
            assert.strictEqual(capturedQuery.isActive, true);
            assert.strictEqual(res.body.count, 1);
        }

        console.log("  [PASS] Controller validations, initial assign, 409 duplicate guard, reassignment, audit log, and active filter verified");
    } finally {
        Agreement.findById = origAgrFindById;
        User.findById = origUserFindById;
        User.find = origUserFind;
        AuditEntry.create = origAuditCreate;
    }
}

async function runLiveApiProbes() {
    const baseUrl = process.env.TEST_API_URL || "http://localhost:5000";
    let healthOk = false;
    try {
        const h = await fetch(`${baseUrl}/api/health`);
        healthOk = h.ok;
    } catch {
        healthOk = false;
    }

    if (!healthOk || !process.env.MONGODB_URI) {
        console.log("=== Part 2: Skipped live HTTP probes (backend or MONGODB_URI unavailable) ===");
        return;
    }

    console.log("=== Part 2: Non-Destructive Live HTTP RBAC & Validation Probes ===");
    await mongoose.connect(process.env.MONGODB_URI);
    try {
        const findRoleUser = (role) => User.findOne({ role, isActive: true }).lean();

        const [coordUser, stuUser, empUser, facUser, supUser, hodUser, deanUser, activeIndSup, executedAgr] = await Promise.all([
            findRoleUser("INTERNSHIP_COORDINATOR"),
            findRoleUser("STUDENT"),
            findRoleUser("EMPLOYER_ADMIN"),
            findRoleUser("FACULTY_SUPERVISOR"),
            findRoleUser("INDUSTRY_SUPERVISOR"),
            findRoleUser("HOD"),
            findRoleUser("DEAN"),
            User.findOne({
                role: "INDUSTRY_SUPERVISOR",
                isActive: true,
                accountStatus: { $nin: ["PENDING_APPROVAL", "SUSPENDED", "REJECTED"] }
            }).lean(),
            Agreement.findOne({ status: "EXECUTED" }).lean()
        ]);

        assert.ok(executedAgr && activeIndSup && facUser, "Seeded EXECUTED agreement, active INDUSTRY_SUPERVISOR, and FACULTY_SUPERVISOR must exist");
        const targetAgrId = String(executedAgr._id);
        const activeSupId = String(activeIndSup._id);
        const facultyId = String(facUser._id);

        // Unauthenticated -> 401
        {
            const r1 = await fetch(`${baseUrl}/api/institutional/industry-supervisors`);
            assert.strictEqual(r1.status, 401);
            const r2 = await fetch(`${baseUrl}/api/institutional/agreements/${targetAgrId}/assign-industry-supervisor`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ industrySupervisorId: activeSupId })
            });
            assert.strictEqual(r2.status, 401);
        }

        const coordTok = coordUser ? generateToken(coordUser) : null;
        for (const [role, userDoc] of [
            ["STUDENT", stuUser],
            ["EMPLOYER_ADMIN", empUser],
            ["FACULTY_SUPERVISOR", facUser],
            ["INDUSTRY_SUPERVISOR", supUser],
            ["HOD", hodUser],
            ["DEAN", deanUser]
        ]) {
            assert.ok(userDoc, `Active ${role} account must exist in DB`);
            const r = await fetch(`${baseUrl}/api/institutional/agreements/${targetAgrId}/assign-industry-supervisor`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${generateToken(userDoc)}` },
                body: JSON.stringify({ industrySupervisorId: activeSupId })
            });
            assert.strictEqual(r.status, 403, `${role} must receive 403 Forbidden`);
        }

        assert.ok(coordTok, "Active INTERNSHIP_COORDINATOR account must exist in DB");

        // Malformed ID -> 400
        const rBad = await fetch(`${baseUrl}/api/institutional/agreements/not-valid-id/assign-industry-supervisor`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${coordTok}` },
            body: JSON.stringify({ industrySupervisorId: activeSupId })
        });
        assert.strictEqual(rBad.status, 400);

        // Missing body field -> 400
        const rMissing = await fetch(`${baseUrl}/api/institutional/agreements/${targetAgrId}/assign-industry-supervisor`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${coordTok}` },
            body: JSON.stringify({})
        });
        assert.strictEqual(rMissing.status, 400);

        // Non-existent agreement -> 404
        const r404 = await fetch(`${baseUrl}/api/institutional/agreements/000000000000000000000000/assign-industry-supervisor`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${coordTok}` },
            body: JSON.stringify({ industrySupervisorId: activeSupId })
        });
        assert.strictEqual(r404.status, 404);

        // Non-INDUSTRY_SUPERVISOR user -> 400
        const rRole = await fetch(`${baseUrl}/api/institutional/agreements/${targetAgrId}/assign-industry-supervisor`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${coordTok}` },
            body: JSON.stringify({ industrySupervisorId: facultyId })
        });
        assert.strictEqual(rRole.status, 400);

        // Active Industry Supervisors dropdown endpoint
        const listRes = await fetch(`${baseUrl}/api/institutional/industry-supervisors`, {
            headers: { Authorization: `Bearer ${coordTok}` }
        });
        const listData = await listRes.json();
        assert.strictEqual(listRes.status, 200);
        assert.ok(listData.supervisors.some((s) => s._id === activeSupId), "Active supervisor list must include active INDUSTRY_SUPERVISOR");
        assert.ok(listData.supervisors.every((s) => s.isActive === true), "All returned supervisors must be active");

        console.log("  [PASS] Live HTTP RBAC (401/403), validation (400/404), and dropdown endpoint verified");
    } finally {
        await mongoose.disconnect();
    }
}

(async () => {
    await runUnitTests();
    await runLiveApiProbes();
    console.log("ALL INDUSTRY SUPERVISOR ASSIGNMENT TESTS PASSED.");
})().catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
});
