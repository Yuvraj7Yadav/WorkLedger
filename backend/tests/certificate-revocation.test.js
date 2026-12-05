const assert = require("assert");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const Certificate = require("../models/Certificate");
const AuditEntry = require("../models/AuditEntry");
const User = require("../models/User");
const mongoose = require("mongoose");
const { authorize } = require("../middleware/auth");
const { generateToken } = require("../utils/jwt");
const {
    revokeCertificate,
    verifyCertificatePublic,
    downloadCertificate
} = require("../controllers/certificateController");

function createMockRes() {
    const res = {
        statusCode: 200,
        headers: {},
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        setHeader(k, v) {
            this.headers[k] = v;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
    return res;
}

async function runUnitTests() {
    console.log("=== Part 1: Unit & Controller Tests (Certificate Revocation) ===");

    // 1. Model schema verification
    assert.ok(Certificate.schema.path("revokedAt"), "Certificate schema must define revokedAt");
    assert.ok(Certificate.schema.path("revokedBy"), "Certificate schema must define revokedBy");
    assert.ok(Certificate.schema.path("revocationReason"), "Certificate schema must define revocationReason");
    assert.ok(
        Certificate.schema.path("status").enumValues.includes("REVOKED"),
        "Certificate status enum must include REVOKED"
    );
    console.log("  [PASS] Certificate schema fields and REVOKED status enum verified");

    // 2. Role authorization middleware verification
    const mw = authorize("ADMIN", "INTERNSHIP_COORDINATOR");
    for (const allowedRole of ["ADMIN", "INTERNSHIP_COORDINATOR"]) {
        let nextCalled = false;
        const res = createMockRes();
        mw({ user: { role: allowedRole } }, res, () => {
            nextCalled = true;
        });
        assert.strictEqual(nextCalled, true, `${allowedRole} should pass authorize middleware`);
    }
    for (const deniedRole of ["STUDENT", "EMPLOYER_ADMIN", "INDUSTRY_SUPERVISOR", "FACULTY_SUPERVISOR", "HOD", "DEAN"]) {
        let nextCalled = false;
        const res = createMockRes();
        mw({ user: { role: deniedRole } }, res, () => {
            nextCalled = true;
        });
        assert.strictEqual(nextCalled, false, `${deniedRole} must not pass authorize middleware`);
        assert.strictEqual(res.statusCode, 403, `${deniedRole} must receive 403 Forbidden`);
    }
    console.log("  [PASS] RBAC middleware allows ADMIN & INTERNSHIP_COORDINATOR and rejects 6 unauthorized roles");

    // 3. Controller RBAC + input validation guards
    {
        const res = createMockRes();
        await revokeCertificate(
            { user: { _id: new mongoose.Types.ObjectId(), role: "STUDENT" }, params: { id: "WL-2026-TEST01" }, body: { reason: "Test" } },
            res
        );
        assert.strictEqual(res.statusCode, 403);
    }
    {
        const res = createMockRes();
        await revokeCertificate(
            { user: { _id: new mongoose.Types.ObjectId(), role: "ADMIN" }, params: { id: "bad!!id" }, body: { reason: "Valid reason" } },
            res
        );
        assert.strictEqual(res.statusCode, 400);
    }
    {
        const res = createMockRes();
        await revokeCertificate(
            { user: { _id: new mongoose.Types.ObjectId(), role: "ADMIN" }, params: { id: new mongoose.Types.ObjectId().toString() }, body: { reason: "   " } },
            res
        );
        assert.strictEqual(res.statusCode, 400);
    }
    console.log("  [PASS] Controller rejects unauthorized role (403), malformed ID (400), and blank reason (400)");

    // 4. Stateful transition & audit integrity via controller stubs
    const origCertFindOne = Certificate.findOne;
    const origCertFindOneAndUpdate = Certificate.findOneAndUpdate;
    const origCertFindById = Certificate.findById;
    const origStartSession = mongoose.startSession;
    const origAuditCreate = AuditEntry.create;

    try {
        const fakeId = new mongoose.Types.ObjectId();
        const adminId = new mongoose.Types.ObjectId();
        const studentId = new mongoose.Types.ObjectId();
        const agreementId = new mongoose.Types.ObjectId();

        // Mock not found -> 404
        Certificate.findOne = async () => null;
        {
            const res = createMockRes();
            await revokeCertificate(
                { user: { _id: adminId, role: "ADMIN", name: "Admin" }, params: { id: fakeId.toString() }, body: { reason: "Missing cert test" } },
                res
            );
            assert.strictEqual(res.statusCode, 404);
        }

        // Mock already REVOKED -> 409 without overwriting
        Certificate.findOne = async () => ({
            _id: fakeId,
            certificateNumber: "WL-2026-REV001",
            status: "REVOKED",
            revokedAt: new Date("2026-01-01T00:00:00Z"),
            revocationReason: "Original reason"
        });
        {
            const res = createMockRes();
            await revokeCertificate(
                { user: { _id: adminId, role: "ADMIN", name: "Admin" }, params: { id: fakeId.toString() }, body: { reason: "Second attempt" } },
                res
            );
            assert.strictEqual(res.statusCode, 409);
        }

        // Mock PENDING -> 400
        Certificate.findOne = async () => ({
            _id: fakeId,
            certificateNumber: "WL-2026-PEND01",
            status: "PENDING"
        });
        {
            const res = createMockRes();
            await revokeCertificate(
                { user: { _id: adminId, role: "INTERNSHIP_COORDINATOR", name: "Coord" }, params: { id: fakeId.toString() }, body: { reason: "Cannot revoke pending" } },
                res
            );
            assert.strictEqual(res.statusCode, 400);
        }

        // Mock ISSUED -> REVOKED transition + single AuditEntry
        const auditLogs = [];
        Certificate.findOne = async () => ({
            _id: fakeId,
            certificateNumber: "WL-2026-QAUNIT",
            studentId,
            agreementId,
            status: "ISSUED"
        });
        mongoose.startSession = async () => ({
            async withTransaction(fn) {
                await fn();
            },
            async endSession() {}
        });
        Certificate.findOneAndUpdate = async (filter, update) => {
            assert.strictEqual(filter.status, "ISSUED");
            return {
                _id: fakeId,
                certificateNumber: "WL-2026-QAUNIT",
                studentId,
                agreementId,
                status: update.$set.status,
                revokedAt: update.$set.revokedAt,
                revokedBy: update.$set.revokedBy,
                revocationReason: update.$set.revocationReason
            };
        };
        AuditEntry.create = async (docs) => {
            const arr = Array.isArray(docs) ? docs : [docs];
            auditLogs.push(...arr);
            return arr;
        };
        Certificate.findById = () => ({
            populate() { return this; },
            then(resolve) {
                resolve({
                    _id: fakeId,
                    certificateNumber: "WL-2026-QAUNIT",
                    status: "REVOKED",
                    revokedAt: new Date(),
                    revokedBy: { _id: adminId, name: "Coordinator", role: "INTERNSHIP_COORDINATOR" },
                    revocationReason: "Academic misconduct confirmed"
                });
            }
        });

        {
            const res = createMockRes();
            await revokeCertificate(
                {
                    user: { _id: adminId, role: "INTERNSHIP_COORDINATOR", name: "Coordinator" },
                    params: { id: fakeId.toString() },
                    body: { reason: "  Academic misconduct confirmed  " },
                    ip: "127.0.0.1"
                },
                res
            );
            assert.strictEqual(res.statusCode, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.certificate.status, "REVOKED");
            assert.strictEqual(res.body.certificate.revocationReason, "Academic misconduct confirmed");
            assert.strictEqual(auditLogs.length, 1);
            assert.strictEqual(auditLogs[0].action, "CERTIFICATE_REVOKED");
            assert.strictEqual(auditLogs[0].details.revocationReason, "Academic misconduct confirmed");
        }

        // Mock public verify for REVOKED certificate
        Certificate.findOne = () => ({
            populate() { return this; },
            then(resolve) {
                resolve({
                    certificateNumber: "WL-2026-QAUNIT",
                    status: "REVOKED",
                    revokedAt: new Date("2026-12-01T10:00:00Z"),
                    revocationReason: "Academic misconduct confirmed",
                    issuedAt: new Date("2026-11-15T10:00:00Z"),
                    metadata: {
                        studentName: "QA Student",
                        registrationNumber: "CS001",
                        department: "CSE",
                        internshipTitle: "Backend Intern",
                        employerName: "QA Org"
                    }
                });
            }
        });
        {
            const res = createMockRes();
            await verifyCertificatePublic({ params: { certificateNumber: "WL-2026-QAUNIT" } }, res);
            assert.strictEqual(res.statusCode, 200);
            assert.strictEqual(res.body.isValid, false);
            assert.strictEqual(res.body.isRevoked, true);
            assert.strictEqual(res.body.certificate.status, "REVOKED");
            assert.strictEqual(res.body.certificate.revocationReason, "Academic misconduct confirmed");
        }

        // Mock download for REVOKED certificate -> blocked with 403
        {
            const res = createMockRes();
            await downloadCertificate({ params: { certificateNumber: "WL-2026-QAUNIT" }, user: null }, res);
            assert.strictEqual(res.statusCode, 403);
            assert.strictEqual(res.body.success, false);
            assert.strictEqual(res.body.isRevoked, true);
        }

        console.log("  [PASS] Controller revocation, audit entry, 409 double-revoke, public verify, and PDF download blocks verified");
    } finally {
        Certificate.findOne = origCertFindOne;
        Certificate.findOneAndUpdate = origCertFindOneAndUpdate;
        Certificate.findById = origCertFindById;
        mongoose.startSession = origStartSession;
        AuditEntry.create = origAuditCreate;
    }
}

async function runLiveApiSecurityProbes() {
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

    console.log("=== Part 2: Non-Destructive Live HTTP Security Probes ===");
    await mongoose.connect(process.env.MONGODB_URI);
    try {
        const findRoleToken = async (role) => {
            const u = await User.findOne({ role, isActive: true }).lean();
            return u ? generateToken(u) : null;
        };

        // Pick an active ISSUED certificate (preferring WL-2026-14E2DF if present, else any ISSUED cert)
        const targetCert =
            (await Certificate.findOne({ certificateNumber: "WL-2026-14E2DF", status: "ISSUED" }).lean()) ||
            (await Certificate.findOne({ status: "ISSUED" }).lean());
        assert.ok(targetCert, "An ISSUED certificate must exist in database for live probes");
        const targetCertNum = targetCert.certificateNumber;

        // Unauthenticated -> 401
        {
            const r = await fetch(`${baseUrl}/api/certificates/${targetCertNum}/revoke`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason: "Unauth test" })
            });
            assert.strictEqual(r.status, 401, "Unauthenticated revoke must return 401");
        }

        // Role probes (403) + Admin/Coord validation probes (400/404) without mutating targetCertNum
        const [studentTok, empTok, facTok, supTok, adminTok, coordTok] = await Promise.all([
            findRoleToken("STUDENT"),
            findRoleToken("EMPLOYER_ADMIN"),
            findRoleToken("FACULTY_SUPERVISOR"),
            findRoleToken("INDUSTRY_SUPERVISOR"),
            findRoleToken("ADMIN"),
            findRoleToken("INTERNSHIP_COORDINATOR")
        ]);

        for (const [label, tok] of [
            ["STUDENT", studentTok],
            ["EMPLOYER_ADMIN", empTok],
            ["FACULTY_SUPERVISOR", facTok],
            ["INDUSTRY_SUPERVISOR", supTok]
        ]) {
            assert.ok(tok, `Active ${label} account must exist in DB`);
            const r = await fetch(`${baseUrl}/api/certificates/${targetCertNum}/revoke`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
                body: JSON.stringify({ reason: `Unauthorized ${label}` })
            });
            assert.strictEqual(r.status, 403, `${label} revoke attempt must return 403`);
        }

        assert.ok(adminTok && coordTok, "Active ADMIN and INTERNSHIP_COORDINATOR accounts must exist in DB");

        // Blank reason -> 400
        const blankRes = await fetch(`${baseUrl}/api/certificates/${targetCertNum}/revoke`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminTok}` },
            body: JSON.stringify({ reason: "   " })
        });
        assert.strictEqual(blankRes.status, 400, "Blank reason must return 400");

        // Malformed ID -> 400
        const badIdRes = await fetch(`${baseUrl}/api/certificates/invalid$id/revoke`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminTok}` },
            body: JSON.stringify({ reason: "Bad ID check" })
        });
        assert.strictEqual(badIdRes.status, 400, "Malformed ID must return 400");

        // Missing certificate -> 404
        const missingRes = await fetch(`${baseUrl}/api/certificates/WL-2026-ZZZZ99/revoke`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${coordTok}` },
            body: JSON.stringify({ reason: "Not found check" })
        });
        assert.strictEqual(missingRes.status, 404, "Non-existent certificate must return 404");

        // Confirm preserved cert remains ISSUED and downloadable
        const verifyRes = await fetch(`${baseUrl}/api/certificates/verify/${targetCertNum}`);
        const verifyData = await verifyRes.json();
        assert.strictEqual(verifyRes.status, 200);
        assert.strictEqual(verifyData.isValid, true);
        assert.strictEqual(verifyData.certificate.status, "ISSUED");

        const dlRes = await fetch(`${baseUrl}/api/certificates/${targetCertNum}/download`);
        assert.strictEqual(dlRes.status, 200);
        assert.ok((dlRes.headers.get("content-type") || "").includes("application/pdf"));

        console.log(`  [PASS] Live HTTP RBAC, input validation, and preserved ${targetCertNum} integrity verified`);
    } finally {
        await mongoose.disconnect();
    }
}

(async () => {
    await runUnitTests();
    await runLiveApiSecurityProbes();
    console.log("ALL CERTIFICATE REVOCATION TESTS PASSED.");
})().catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
});
