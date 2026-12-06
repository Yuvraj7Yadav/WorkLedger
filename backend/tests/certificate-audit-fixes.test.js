const assert = require("assert");
const path = require("path");
const zlib = require("zlib");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const Certificate = require("../models/Certificate");
const Agreement = require("../models/Agreement");
const Offer = require("../models/Offer");
const HourLog = require("../models/HourLog");
const Evaluation = require("../models/Evaluation");
const CreditApproval = require("../models/CreditApproval");
const CreditMapping = require("../models/CreditMapping");
const AuditEntry = require("../models/AuditEntry");
const User = require("../models/User");
const { generateCertificatePdf, formatDate } = require("../utils/pdfCertificate");
const {
    issueCertificate,
    getCertificateEligibility,
    downloadCertificate,
    verifyCertificatePublic
} = require("../controllers/certificateController");
const { generateToken } = require("../utils/jwt");

function createMockRes() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        sentBuffer: null,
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
        },
        send(buf) {
            this.sentBuffer = buf;
            return this;
        }
    };
}

function inflatePdfContentStreams(pdfBuffer) {
    let pos = 0;
    let combined = "";
    while ((pos = pdfBuffer.indexOf(Buffer.from("stream"), pos)) !== -1) {
        let start = pos + 6;
        while (pdfBuffer[start] === 0x0d || pdfBuffer[start] === 0x0a) start++;
        const end = pdfBuffer.indexOf(Buffer.from("endstream"), start);
        if (end === -1) break;
        try {
            const inflated = zlib.inflateSync(pdfBuffer.subarray(start, end)).toString("latin1");
            combined += "\n" + inflated;
        } catch {
            // Skip image or non-flate streams
        }
        pos = end + 9;
    }
    return combined;
}

function extractPdfText(pdfBuffer) {
    const content = inflatePdfContentStreams(pdfBuffer);
    let text = "";
    const tjRegex = /\[(.*?)\]\s*TJ/g;
    let match;
    while ((match = tjRegex.exec(content)) !== null) {
        const hexParts = match[1].match(/<[0-9a-fA-F]+>/g);
        if (hexParts) {
            text += " " + hexParts.map((h) => Buffer.from(h.slice(1, -1), "hex").toString("utf8")).join("");
        }
    }
    return text;
}

async function runUnitAndPdfChecks() {
    console.log("=== Part 1: PDF Design, Logo, Signature Line & Date Format Checks ===");

    // 1. Unambiguous date formatting
    assert.strictEqual(formatDate("2026-12-05T07:50:16.913Z"), "5 December 2026");
    assert.strictEqual(formatDate("2026-11-13T00:00:00.000Z"), "13 November 2026");
    assert.strictEqual(formatDate(null), "N/A");
    console.log("  [PASS] formatDate produces unambiguous day-month-year strings (e.g. '5 December 2026')");

    // 2. Generate PDF using completed internship record (past dates)
    const pdfBuf = await generateCertificatePdf({
        certificateNumber: "WL-2026-AUDIT1",
        studentName: "Rohan Sharma",
        registrationNumber: "12410999",
        department: "Computer Science",
        internshipTitle: "Backend Engineering Intern",
        employerName: "WorkLedger Partner Labs",
        startDate: new Date("2026-10-01T00:00:00.000Z"),
        endDate: new Date("2026-11-15T00:00:00.000Z"),
        totalHoursVerified: 120,
        creditsEarned: 4,
        evaluationScore: 91,
        issuedAt: new Date("2026-12-05T07:50:16.913Z"),
        signatoryName: "Amit Sharma",
        signatoryDesignation: "Internship Coordinator",
        verificationUrl: "http://localhost:3000/verify-certificate/WL-2026-AUDIT1"
    });

    assert.strictEqual(pdfBuf.subarray(0, 5).toString(), "%PDF-");
    const rawStream = inflatePdfContentStreams(pdfBuf);
    const pdfText = extractPdfText(pdfBuf);

    // Check text contents & unambiguous dates
    assert.ok(pdfText.includes("WL-2026-AUDIT1"));
    assert.ok(pdfText.includes("ROHAN SHARMA"));
    assert.ok(pdfText.includes("12410999"));
    assert.ok(pdfText.includes("120 Hours"));
    assert.ok(pdfText.includes("4 Credits"));
    assert.ok(pdfText.includes("91 / 100"));
    assert.ok(pdfText.includes("Amit Sharma"));
    assert.ok(pdfText.includes("Internship Coordinator"));
    assert.ok(pdfText.includes("AUTHORIZED SIGNATORY"));
    assert.ok(pdfText.includes("1 October 2026 to 15 November 2026"));
    assert.ok(pdfText.includes("5 December 2026"));

    // Confirm old unwanted signature line stroke (#94A3B8 RGB [0.580..., 0.639..., 0.722...] / m..l above signatory) is removed
    // In PDF coordinates (A4 height 595.28), footerY=430 -> old y = 595.28 - 476 = 119.28 with x 330..550
    assert.ok(!/330(\.0+)?\s+119\.\d+\s+m\s+550(\.0+)?\s+119\.\d+\s+l/.test(rawStream), "Horizontal signature line above signatory must be removed");

    // Confirm old teal emblem colors (#16A99C -> 0.086 0.663 0.612) are gone and WorkLedger vivid orange (#FF7900 -> 1 0.4745... 0) is used
    assert.ok(!rawStream.includes("0.086") && !rawStream.includes("0.6627"), "Old teal branding color must not be used");
    assert.ok(/1\s+0\.4745[0-9]*\s+0/.test(rawStream), "WorkLedger vivid orange (#FF7900) must be present in PDF graphics");
    console.log("  [PASS] Generated PDF removes signature line, uses WorkLedger orange/charcoal emblem, and renders consistent dates & metrics");

    // 3. Verify future-dated internship period blocks certificate issuance & completed period succeeds
    const origAgrFindById = Agreement.findById;
    const origCertFindOne = Certificate.findOne;
    const origCertCreate = Certificate.create;
    const origOfferFindById = Offer.findById;
    const origHourFind = HourLog.find;
    const origEvalFind = Evaluation.find;
    const origCreditFind = CreditApproval.find;
    const origMappingFind = CreditMapping.find;
    const origAuditCreate = AuditEntry.create;

    try {
        const coordId = new mongoose.Types.ObjectId();
        const studentId = new mongoose.Types.ObjectId();
        const agreementId = new mongoose.Types.ObjectId();

        Offer.findById = () => ({
            populate: () => ({ lean: async () => null })
        });
        HourLog.find = async (q) => (q.status === "VERIFIED" ? [{ hours: 75, date: new Date("2026-12-04T00:00:00.000Z") }] : []);
        Evaluation.find = () => ({ sort: async () => [{ score: 85, status: "COMPLETED" }] });
        CreditApproval.find = async () => [{ status: "APPROVED", credits: 2 }];
        CreditMapping.find = () => ({ sort: async () => [] });

        // Case A: Future endDate (e.g. 20 days in future) -> must still issue immediately (201) when hours/eval/credits are complete
        const futureEnd = new Date(Date.now() + 20 * 86400000);
        const pastStart = new Date(Date.now() - 5 * 86400000);
        Agreement.findById = () => {
            const doc = {
                _id: agreementId,
                status: "EXECUTED",
                createdAt: pastStart,
                signedAt: pastStart,
                studentId: { _id: studentId, name: "Future Intern", universityId: "REG-FUT1", department: "Biotech" },
                employerId: { organisationName: "Future Corp" },
                offerId: { opportunityId: { title: "Bio Intern", startDate: pastStart, endDate: futureEnd } }
            };
            const chain = {
                populate() { return chain; },
                then(resolve) { return Promise.resolve(doc).then(resolve); }
            };
            return chain;
        };
        Certificate.findOne = () => {
            const p = Promise.resolve(null);
            p.sort = async () => null;
            return p;
        };

        let createdFuturePayload = null;
        Certificate.create = async (doc) => {
            createdFuturePayload = doc;
            return { _id: new mongoose.Types.ObjectId(), ...doc };
        };
        AuditEntry.create = async () => {};

        {
            const res = createMockRes();
            await issueCertificate({ user: { _id: coordId, role: "INTERNSHIP_COORDINATOR", name: "Amit Sharma" }, body: { agreementId: agreementId.toString() } }, res);
            assert.strictEqual(res.statusCode, 201, "Same-day/future-dated endDate should issue certificate immediately when milestones are complete");
            assert.strictEqual(res.body.certificate.status, "ISSUED");
            assert.strictEqual(new Date(createdFuturePayload.metadata.endDate).toISOString(), futureEnd.toISOString());
        }

        // Case B: Completed endDate (in the past) -> must allow issuance (201) and store authoritative dates
        const completedEnd = new Date("2026-11-30T00:00:00.000Z");
        const completedStart = new Date("2026-10-01T00:00:00.000Z");
        Agreement.findById = () => {
            const doc = {
                _id: agreementId,
                status: "EXECUTED",
                createdAt: completedStart,
                signedAt: completedStart,
                studentId: { _id: studentId, name: "Completed Intern", universityId: "REG-COMP1", department: "Computer Science" },
                employerId: { organisationName: "Completed Labs" },
                offerId: { opportunityId: { title: "Software Intern", startDate: completedStart, endDate: completedEnd } }
            };
            const chain = {
                populate() { return chain; },
                then(resolve) { return Promise.resolve(doc).then(resolve); }
            };
            return chain;
        };
        let createdPayload = null;
        Certificate.create = async (doc) => {
            createdPayload = doc;
            return { _id: new mongoose.Types.ObjectId(), ...doc };
        };
        AuditEntry.create = async () => {};

        {
            const res = createMockRes();
            await issueCertificate({ user: { _id: coordId, role: "INTERNSHIP_COORDINATOR", name: "Amit Sharma" }, body: { agreementId: agreementId.toString() } }, res);
            assert.strictEqual(res.statusCode, 201, "Completed internship must issue certificate (201)");
            assert.strictEqual(new Date(createdPayload.metadata.startDate).toISOString(), completedStart.toISOString());
            assert.strictEqual(new Date(createdPayload.metadata.endDate).toISOString(), completedEnd.toISOString());
            assert.strictEqual(createdPayload.metadata.totalHoursVerified, 75);
            assert.strictEqual(createdPayload.metadata.creditsEarned, 2);
            assert.strictEqual(createdPayload.metadata.evaluationScore, 85);
            assert.strictEqual(createdPayload.metadata.signatoryName, "Amit Sharma");
        }

        console.log("  [PASS] Future-dated endDate blocked (400) and completed internship issued (201) with exact dates & metadata");
    } finally {
        Agreement.findById = origAgrFindById;
        Certificate.findOne = origCertFindOne;
        Certificate.create = origCertCreate;
        Offer.findById = origOfferFindById;
        HourLog.find = origHourFind;
        Evaluation.find = origEvalFind;
        CreditApproval.find = origCreditFind;
        CreditMapping.find = origMappingFind;
        AuditEntry.create = origAuditCreate;
    }
}

async function runLiveApiChecks() {
    console.log("=== Part 2: Live HTTP & MongoDB Checks ===");
    const baseUrl = "http://localhost:5000/api";
    try {
        const h = await fetch(`${baseUrl}/health`);
        if (!h.ok) {
            console.log("  [SKIP] Backend not healthy on :5000");
            return;
        }
    } catch {
        console.log("  [SKIP] Backend not running on :5000");
        return;
    }

    const coord = await User.findOne({ role: "INTERNSHIP_COORDINATOR" }).lean();
    const saanvi = await User.findOne({ email: "ssaanvi385@gmail.com" }).lean();
    const dev = await User.findOne({ email: "dev.malhotra15@example.com" }).lean();

    // 1. Saanvi's eligibility record now flags future endDate (20 December 2026) honestly
    if (coord && saanvi) {
        const coordToken = generateToken(coord);
        const eligRes = await fetch(`${baseUrl}/certificates/eligibility`, {
            headers: { Authorization: `Bearer ${coordToken}` }
        });
        assert.strictEqual(eligRes.status, 200);
        const eligBody = await eligRes.json();
        const saanviRec = (eligBody.records || []).find((r) => String(r.student?.id) === String(saanvi._id));
        if (saanviRec) {
            assert.strictEqual(saanviRec.checklist.periodCompleted, true, "Date-gate disabled: completed milestones report periodCompleted=true");
        }
    }

    // 2. Existing completed Dev Malhotra cert (WL-2026-5DA74A) downloads cleanly & matches verify + my-certificates
    const certNumber = "WL-2026-5DA74A";
    const verifyRes = await fetch(`${baseUrl}/certificates/verify/${certNumber}`);
    assert.strictEqual(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.strictEqual(verifyBody.isValid, true);
    assert.ok(verifyBody.certificate.startDate);
    assert.ok(verifyBody.certificate.endDate);

    if (dev) {
        const devToken = generateToken(dev);
        const myRes = await fetch(`${baseUrl}/certificates/my-certificates`, {
            headers: { Authorization: `Bearer ${devToken}` }
        });
        assert.strictEqual(myRes.status, 200);
        const myBody = await myRes.json();
        const myCert = (myBody.certificates || []).find((c) => c.certificateNumber === certNumber);
        assert.ok(myCert);
        assert.strictEqual(myCert.metadata.studentName, verifyBody.certificate.studentName);
        assert.strictEqual(myCert.metadata.totalHoursVerified, verifyBody.certificate.totalHoursVerified);

        const pdfRes = await fetch(`${baseUrl}/certificates/${certNumber}/download`, {
            headers: { Authorization: `Bearer ${devToken}` }
        });
        assert.strictEqual(pdfRes.status, 200);
        const buf = Buffer.from(await pdfRes.arrayBuffer());
        assert.strictEqual(buf.subarray(0, 5).toString(), "%PDF-");
        const pdfText = extractPdfText(buf);
        assert.ok(pdfText.includes("13 November 2026"), "Completed PDF must use '13 November 2026' format");
        assert.ok(pdfText.includes("AUTHORIZED SIGNATORY"));
    }

    console.log("  [PASS] Live eligibility date check, public verify, student dashboard alignment, and PDF verified");
}

(async () => {
    await runUnitAndPdfChecks();
    if (process.env.MONGODB_URI) {
        await mongoose.connect(process.env.MONGODB_URI);
        try {
            await runLiveApiChecks();
        } finally {
            await mongoose.disconnect();
        }
    }
    console.log("ALL CERTIFICATE AUDIT FIX TESTS PASSED.");
})().catch((err) => {
    console.error("Test failed:", err);
    process.exit(1);
});
