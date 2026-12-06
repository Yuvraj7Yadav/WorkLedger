require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const assert = require("assert");
const http = require("http");
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

require("../models");
const User = require("../models/User");
const Employer = require("../models/Employer");
const Opportunity = require("../models/Opportunity");
const Application = require("../models/Application");
const Offer = require("../models/Offer");
const Agreement = require("../models/Agreement");
const Signature = require("../models/Signature");
const HourLog = require("../models/HourLog");
const Evaluation = require("../models/Evaluation");
const Rubric = require("../models/Rubric");
const CreditMapping = require("../models/CreditMapping");
const CreditApproval = require("../models/CreditApproval");
const Certificate = require("../models/Certificate");
const AuditEntry = require("../models/AuditEntry");
const apiRoutes = require("../routes");
const errorHandler = require("../middleware/errorHandler");
const { generateToken } = require("../utils/jwt");

function buildTestMongoUri(rawUri) {
    if (!rawUri) throw new Error("MONGODB_URI is required");
    const parsed = new URL(rawUri);
    parsed.pathname = "/internship_management_test";
    return parsed.toString();
}

async function runIsolatedCertificateE2E() {
    console.log("================================================================================");
    console.log("   ISOLATED CERTIFICATE ISSUANCE, PDF & QR VERIFICATION TEST (TEST DB)");
    console.log("================================================================================");

    const testUri = buildTestMongoUri(process.env.MONGODB_URI);
    await mongoose.connect(testUri);
    assert.strictEqual(
        mongoose.connection.name,
        "internship_management_test",
        "Refusing to run test outside internship_management_test"
    );

    const app = express();
    app.use(express.json());
    app.use("/api", apiRoutes);
    app.use(errorHandler);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const suffix = Date.now();
    const createdIds = {
        users: [],
        employers: [],
        opportunities: [],
        applications: [],
        offers: [],
        agreements: [],
        signatures: [],
        hourLogs: [],
        evaluations: [],
        rubrics: [],
        creditMappings: [],
        creditApprovals: [],
        certificates: []
    };

    try {
        const hash = await bcrypt.hash("IsoTest#2026!", 10);

        const coordinator = await User.create({
            name: "Iso Test Coordinator",
            email: `iso.coord.${suffix}@test.edu`,
            passwordHash: hash,
            role: "INTERNSHIP_COORDINATOR",
            userType: "INTERNAL",
            department: "Computer Science",
            universityId: `ISO-CRD-${suffix}`,
            accountStatus: "ACTIVE",
            isActive: true
        });
        createdIds.users.push(coordinator._id);

        const faculty = await User.create({
            name: "Iso Test Faculty",
            email: `iso.faculty.${suffix}@test.edu`,
            passwordHash: hash,
            role: "FACULTY_SUPERVISOR",
            userType: "INTERNAL",
            department: "Computer Science",
            universityId: `ISO-FAC-${suffix}`,
            accountStatus: "ACTIVE",
            isActive: true
        });
        createdIds.users.push(faculty._id);

        const employerAdmin = await User.create({
            name: "Iso Test Employer Admin",
            email: `iso.emp.${suffix}@test.com`,
            passwordHash: hash,
            role: "EMPLOYER_ADMIN",
            userType: "EXTERNAL",
            department: "Engineering",
            externalIdentityRef: `ISO-EMP-${suffix}`,
            accountStatus: "ACTIVE",
            isActive: true
        });
        createdIds.users.push(employerAdmin._id);

        const student = await User.create({
            name: "Iso Test Student",
            email: `iso.stu.${suffix}@test.edu`,
            passwordHash: hash,
            role: "STUDENT",
            userType: "INTERNAL",
            department: "Computer Science",
            universityId: `12499${String(suffix).slice(-4)}`,
            registrationNumber: `12499${String(suffix).slice(-4)}`,
            accountStatus: "ACTIVE",
            isActive: true
        });
        createdIds.users.push(student._id);

        const employer = await Employer.create({
            organisationName: `Iso Tech Pvt Ltd ${suffix}`,
            contactEmail: `hr.${suffix}@test.com`,
            primaryAdminId: employerAdmin._id,
            verificationStatus: "VERIFIED",
            isActive: true,
            address: { street: "Tech Park", city: "Chandigarh", state: "Punjab", country: "India", raw: "Tech Park" }
        });
        createdIds.employers.push(employer._id);

        const opp = await Opportunity.create({
            employerId: employer._id,
            title: `Isolated Cert Test Internship ${suffix}`,
            description: "Synthetic past-date placement to verify full certificate issuance, PDF rendering, and QR endpoint.",
            type: "INTERNSHIP",
            mode: "HYBRID",
            location: "Chandigarh",
            stipend: 10000,
            durationWeeks: 12,
            openingsCount: 1,
            applicationDeadline: new Date("2026-08-31T00:00:00.000Z"),
            status: "OPEN",
            requiredSkills: ["Node.js"]
        });
        createdIds.opportunities.push(opp._id);

        const application = await Application.create({
            studentId: student._id,
            opportunityId: opp._id,
            employerId: employer._id,
            status: "ACCEPTED",
            appliedAt: new Date("2026-05-15T00:00:00.000Z")
        });
        createdIds.applications.push(application._id);

        const startDate = new Date("2026-06-01T00:00:00.000Z");
        const endDate = new Date("2026-08-31T00:00:00.000Z");

        const offer = await Offer.create({
            applicationId: application._id,
            studentId: student._id,
            opportunityId: opp._id,
            employerId: employer._id,
            stipend: { amount: 10000, currency: "INR" },
            startDate,
            endDate,
            status: "ACCEPTED",
            acceptedAt: new Date("2026-05-20T00:00:00.000Z")
        });
        createdIds.offers.push(offer._id);

        const agreement = await Agreement.create({
            applicationId: application._id,
            offerId: offer._id,
            studentId: student._id,
            employerId: employer._id,
            facultySupervisorId: faculty._id,
            templateVersion: "v1.0-NEP2020",
            status: "EXECUTED",
            signedAt: new Date("2026-05-25T00:00:00.000Z")
        });
        createdIds.agreements.push(agreement._id);

        const sigs = await Signature.insertMany([
            { agreementId: agreement._id, signerId: student._id, signerRole: "STUDENT", status: "SIGNED", signedAt: new Date() },
            { agreementId: agreement._id, signerId: employerAdmin._id, signerRole: "EMPLOYER_ADMIN", status: "SIGNED", signedAt: new Date() },
            { agreementId: agreement._id, signerId: faculty._id, signerRole: "FACULTY_SUPERVISOR", status: "SIGNED", signedAt: new Date() }
        ]);
        createdIds.signatures.push(...sigs.map((s) => s._id));

        const logs = await HourLog.insertMany([
            { studentId: student._id, agreementId: agreement._id, date: new Date("2026-06-15"), hours: 20, description: "Week 1-2", status: "VERIFIED", isTest: false },
            { studentId: student._id, agreementId: agreement._id, date: new Date("2026-07-15"), hours: 20, description: "Week 3-6", status: "VERIFIED", isTest: false },
            { studentId: student._id, agreementId: agreement._id, date: new Date("2026-08-15"), hours: 20, description: "Week 7-12", status: "VERIFIED", isTest: false }
        ]);
        createdIds.hourLogs.push(...logs.map((l) => l._id));

        let rubric = await Rubric.findOne({ isActive: true });
        if (!rubric) {
            rubric = await Rubric.create({
                name: "Test NEP Rubric",
                criteria: [{ name: "Delivery", maxScore: 100 }],
                maxScore: 100,
                isActive: true,
                createdBy: faculty._id
            });
            createdIds.rubrics.push(rubric._id);
        }

        const evalDoc = await Evaluation.create({
            agreementId: agreement._id,
            studentId: student._id,
            evaluatorId: faculty._id,
            rubricId: rubric._id,
            score: 92,
            comments: "Excellent industrial delivery",
            status: "COMPLETED"
        });
        createdIds.evaluations.push(evalDoc._id);

        let mapping = await CreditMapping.findOne({ isActive: true, credits: 2 });
        if (!mapping) {
            mapping = await CreditMapping.create({
                name: "Test 2 Credits Tier",
                minHours: 60,
                maxHours: 119,
                credits: 2,
                isActive: true
            });
            createdIds.creditMappings.push(mapping._id);
        }

        const creditApp = await CreditApproval.create({
            studentId: student._id,
            agreementId: agreement._id,
            creditMappingId: mapping._id,
            credits: 2,
            status: "APPROVED",
            approvedBy: faculty._id,
            approvedAt: new Date()
        });
        createdIds.creditApprovals.push(creditApp._id);

        const coordToken = generateToken(coordinator);
        const studentToken = generateToken(student);

        // 1. Eligibility check
        const eligRes = await fetch(`${baseUrl}/certificates/eligibility`, {
            headers: { Authorization: `Bearer ${coordToken}` }
        });
        const eligJson = await eligRes.json();
        assert.strictEqual(eligRes.status, 200, "Eligibility endpoint should return 200");
        const matchedEligible = (eligJson.records || []).find((e) => String(e.agreementId) === String(agreement._id));
        assert.ok(matchedEligible, "Agreement must appear in eligibility records");
        assert.strictEqual(matchedEligible.isEligible, true, `Expected isEligible=true, reasons=${JSON.stringify(matchedEligible.reasons)}`);
        assert.strictEqual(matchedEligible.checklist.totalVerifiedHours, 60);
        assert.strictEqual(matchedEligible.checklist.creditsEarned, 2);
        console.log("PASS 1: Certificate eligibility verified (60h, 2 Cr, 92/100, completed period)");

        // 2. Certificate issuance
        const issueRes = await fetch(`${baseUrl}/certificates/issue`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${coordToken}`
            },
            body: JSON.stringify({ agreementId: agreement._id.toString() })
        });
        const issueJson = await issueRes.json();
        assert.strictEqual(issueRes.status, 201, `Issue endpoint expected 201, got ${issueRes.status}: ${JSON.stringify(issueJson)}`);
        const cert = issueJson.certificate;
        assert.ok(cert?._id && cert?.certificateNumber, "Issued certificate should return ID and certificateNumber");
        assert.strictEqual(cert.status, "ISSUED");
        createdIds.certificates.push(cert._id);
        console.log(`PASS 2: Certificate issued (${cert.certificateNumber})`);

        // 3. Student certificate view + PDF download
        const myCertsRes = await fetch(`${baseUrl}/certificates/my-certificates`, {
            headers: { Authorization: `Bearer ${studentToken}` }
        });
        const myCertsJson = await myCertsRes.json();
        assert.strictEqual(myCertsRes.status, 200);
        assert.ok((myCertsJson.certificates || []).some((c) => String(c._id) === String(cert._id)));

        const pdfRes = await fetch(`${baseUrl}/certificates/${encodeURIComponent(cert.certificateNumber)}/download`, {
            headers: { Authorization: `Bearer ${studentToken}` }
        });
        assert.strictEqual(pdfRes.status, 200, "PDF download should return 200");
        assert.ok((pdfRes.headers.get("content-type") || "").includes("application/pdf"), "Content-Type must be application/pdf");
        const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
        assert.ok(pdfBytes.subarray(0, 5).toString("utf8") === "%PDF-", "Downloaded file must have valid %PDF- signature");
        assert.ok(pdfBytes.length > 2000, `PDF byte length expected > 2000, got ${pdfBytes.length}`);
        console.log(`PASS 3: Student fetched certificate & valid PDF downloaded (${pdfBytes.length} bytes)`);

        // 4. Public QR / certificate number verification endpoint
        const verifyRes = await fetch(`${baseUrl}/certificates/verify/${encodeURIComponent(cert.certificateNumber)}`);
        const verifyJson = await verifyRes.json();
        assert.strictEqual(verifyRes.status, 200, "Public verify endpoint should return 200");
        assert.strictEqual(verifyJson.certificate.certificateNumber, cert.certificateNumber);
        assert.strictEqual(verifyJson.certificate.status, "ISSUED");
        assert.strictEqual(verifyJson.certificate.totalHoursVerified, 60);
        assert.strictEqual(verifyJson.certificate.creditsEarned, 2);
        assert.strictEqual(verifyJson.certificate.evaluationScore, 92);
        console.log(`PASS 4: Public QR/URL verification succeeded for ${cert.certificateNumber}`);

        console.log("ALL 4 ISOLATED CERTIFICATE E2E TESTS PASSED");
    } finally {
        await Promise.all([
            createdIds.certificates.length ? Certificate.deleteMany({ _id: { $in: createdIds.certificates } }) : Promise.resolve(),
            createdIds.creditApprovals.length ? CreditApproval.deleteMany({ _id: { $in: createdIds.creditApprovals } }) : Promise.resolve(),
            createdIds.evaluations.length ? Evaluation.deleteMany({ _id: { $in: createdIds.evaluations } }) : Promise.resolve(),
            createdIds.hourLogs.length ? HourLog.deleteMany({ _id: { $in: createdIds.hourLogs } }) : Promise.resolve(),
            createdIds.signatures.length ? Signature.deleteMany({ _id: { $in: createdIds.signatures } }) : Promise.resolve(),
            createdIds.agreements.length ? Agreement.deleteMany({ _id: { $in: createdIds.agreements } }) : Promise.resolve(),
            createdIds.offers.length ? Offer.deleteMany({ _id: { $in: createdIds.offers } }) : Promise.resolve(),
            createdIds.applications.length ? Application.deleteMany({ _id: { $in: createdIds.applications } }) : Promise.resolve(),
            createdIds.opportunities.length ? Opportunity.deleteMany({ _id: { $in: createdIds.opportunities } }) : Promise.resolve(),
            createdIds.employers.length ? Employer.deleteMany({ _id: { $in: createdIds.employers } }) : Promise.resolve(),
            createdIds.rubrics.length ? Rubric.deleteMany({ _id: { $in: createdIds.rubrics } }) : Promise.resolve(),
            createdIds.creditMappings.length ? CreditMapping.deleteMany({ _id: { $in: createdIds.creditMappings } }) : Promise.resolve(),
            createdIds.users.length ? User.deleteMany({ _id: { $in: createdIds.users } }) : Promise.resolve(),
            createdIds.users.length ? AuditEntry.deleteMany({ actorId: { $in: createdIds.users } }) : Promise.resolve()
        ]);
        await new Promise((resolve) => server.close(resolve));
        await mongoose.disconnect();
    }
}

runIsolatedCertificateE2E().catch((err) => {
    console.error(err);
    process.exit(1);
});
