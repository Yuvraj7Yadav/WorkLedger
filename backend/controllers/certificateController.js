const crypto = require("crypto");
const mongoose = require("mongoose");
const Certificate = require("../models/Certificate");
const Agreement = require("../models/Agreement");
const Offer = require("../models/Offer");
const HourLog = require("../models/HourLog");
const Evaluation = require("../models/Evaluation");
const CreditApproval = require("../models/CreditApproval");
const CreditMapping = require("../models/CreditMapping");
const User = require("../models/User");
const AuditEntry = require("../models/AuditEntry");
const { generateCertificatePdf, formatDate: formatDisplayDate } = require("../utils/pdfCertificate");

/**
 * Resolves authoritative start/end dates and period completion state for an agreement.
 * Never fabricates dates from agreement.updatedAt or current timestamp when opportunity/agreement dates exist.
 */
async function resolveAgreementPeriod(agreement, verifiedLogs = [], now = new Date()) {
    let offerDoc = agreement.offerId;
    if (offerDoc && (!offerDoc.opportunityId || !offerDoc.opportunityId.title)) {
        offerDoc = await Offer.findById(offerDoc._id || offerDoc)
            .populate("opportunityId", "title type startDate endDate location")
            .lean();
    }
    const opp = offerDoc?.opportunityId || null;

    const startDate = agreement.startDate || opp?.startDate || agreement.signedAt || agreement.createdAt || null;
    const scheduledEndDate = agreement.endDate || opp?.endDate || null;

    let latestVerifiedLogDate = null;
    for (const log of verifiedLogs) {
        if (log?.date) {
            const d = new Date(log.date);
            if (!isNaN(d.getTime()) && (!latestVerifiedLogDate || d.getTime() > latestVerifiedLogDate.getTime())) {
                latestVerifiedLogDate = d;
            }
        }
    }

    const startMs = startDate ? new Date(startDate).getTime() : null;
    const scheduledEndMs = scheduledEndDate ? new Date(scheduledEndDate).getTime() : null;
    const periodDatesValid = !(startMs !== null && scheduledEndMs !== null && startMs > scheduledEndMs);

    // Completion certificates cannot be issued before a scheduled endDate has passed.
    const periodCompleted = scheduledEndMs !== null ? scheduledEndMs <= now.getTime() : true;
    const endDate = scheduledEndDate || latestVerifiedLogDate || null;

    return {
        opportunity: opp,
        startDate,
        endDate,
        scheduledEndDate,
        hasScheduledEndDate: scheduledEndMs !== null,
        periodDatesValid,
        periodCompleted
    };
}

/**
 * Computes eligibility details for a specific agreement
 */
async function evaluateAgreementEligibility(agreement) {
    const agreementId = agreement._id;

    // 1. Check Agreement Execution
    const isExecuted = agreement.status === "EXECUTED";

    // 2. Check Verified Work Hours (excluding synthetic QA test records)
    const verifiedLogs = await HourLog.find({ agreementId, status: "VERIFIED", isTest: { $ne: true } });
    const pendingLogs = await HourLog.find({ agreementId, status: "SUBMITTED" });
    const totalVerifiedHours = verifiedLogs.reduce((acc, log) => acc + (log.hours || 0), 0);

    // Rule: Minimum 60 verified hours (standard NEP 2020 entry threshold in WorkLedger)
    const hoursVerified = totalVerifiedHours >= 60;

    // 3. Check Authoritative Internship Period Dates
    const period = await resolveAgreementPeriod(agreement, verifiedLogs);

    // 4. Check Final Performance Evaluation
    const completedEvaluations = await Evaluation.find({
        agreementId,
        status: { $in: ["COMPLETED", "SUBMITTED"] }
    }).sort({ score: -1 });

    const hasEvaluation = completedEvaluations.length > 0 && completedEvaluations[0].score !== undefined;
    const latestEvaluation = hasEvaluation ? completedEvaluations[0] : null;

    // 5. Check Academic Credit Approval
    const creditApprovals = await CreditApproval.find({ agreementId });
    const approvedCredit = creditApprovals.find(c => c.status === "APPROVED");
    const pendingCredit = creditApprovals.find(c => c.status === "PENDING");

    // If an approval exists, it must be APPROVED. If no approval requested yet, derive from active CreditMapping
    let creditsApproved = true;
    let creditsEarned = 0;

    if (approvedCredit) {
        creditsApproved = true;
        creditsEarned = approvedCredit.credits || 0;
    } else if (pendingCredit) {
        creditsApproved = false; // Pending approval blocks issuance
    } else {
        // Query active credit mappings dynamically from authoritative source
        const activeMappings = await CreditMapping.find({ isActive: true }).sort({ minHours: -1 });
        if (activeMappings && activeMappings.length > 0) {
            for (const mapping of activeMappings) {
                if (totalVerifiedHours >= mapping.minHours) {
                    creditsEarned = mapping.credits;
                    break;
                }
            }
        } else {
            // Consistent NEP fallback if no active mappings found in database
            if (totalVerifiedHours >= 360) creditsEarned = 12;
            else if (totalVerifiedHours >= 240) creditsEarned = 8;
            else if (totalVerifiedHours >= 120) creditsEarned = 4;
            else if (totalVerifiedHours >= 60) creditsEarned = 2;
            else creditsEarned = 0;
        }
    }

    // 6. Check if certificate is already issued or revoked
    const existingCertificate = await Certificate.findOne({
        agreementId,
        status: { $in: ["ISSUED", "REVOKED"] }
    }).sort({ createdAt: -1 });
    const alreadyIssued = existingCertificate?.status === "ISSUED";
    const isRevoked = existingCertificate?.status === "REVOKED";

    // Compile checklist & unmet reasons
    const reasons = [];
    if (!isExecuted) {
        reasons.push(`Tripartite agreement status is '${agreement.status}' (must be 'EXECUTED').`);
    }
    if (!period.periodDatesValid) {
        reasons.push(`Internship period dates are invalid (start date ${formatDisplayDate(period.startDate)} is after end date ${formatDisplayDate(period.scheduledEndDate)}).`);
    }
    if (!period.periodCompleted) {
        reasons.push(`Internship period has not concluded yet (ends ${formatDisplayDate(period.scheduledEndDate)}). Completion certificates cannot be issued before the internship end date.`);
    }
    if (pendingLogs.length > 0) {
        reasons.push(`${pendingLogs.length} pending work-hour log(s) awaiting supervisor verification.`);
    }
    if (!hoursVerified) {
        reasons.push(`Insufficient verified hours: ${totalVerifiedHours} hrs logged (minimum 60 verified hours required for NEP certificate).`);
    }
    if (!hasEvaluation) {
        reasons.push("Final supervisor performance evaluation has not been completed.");
    }
    if (pendingCredit) {
        reasons.push("Academic credit approval is currently pending faculty/HOD endorsement.");
    }
    if (alreadyIssued) {
        reasons.push(`Certificate has already been issued (${existingCertificate.certificateNumber}).`);
    }
    if (isRevoked) {
        reasons.push(`Certificate (${existingCertificate.certificateNumber}) has been revoked.`);
    }

    const isEligible =
        isExecuted &&
        period.periodDatesValid &&
        period.periodCompleted &&
        hoursVerified &&
        hasEvaluation &&
        creditsApproved &&
        !alreadyIssued &&
        !isRevoked &&
        pendingLogs.length === 0;

    return {
        isEligible,
        reasons,
        checklist: {
            agreementExecuted: isExecuted,
            periodDatesValid: period.periodDatesValid,
            periodCompleted: period.periodCompleted,
            startDate: period.startDate,
            endDate: period.endDate,
            hoursVerified,
            totalVerifiedHours,
            pendingLogsCount: pendingLogs.length,
            evaluationCompleted: hasEvaluation,
            evaluationScore: latestEvaluation?.score || 0,
            creditsApproved,
            creditsEarned,
            alreadyIssued,
            isRevoked,
            certificateNumber: existingCertificate?.certificateNumber || null
        },
        period,
        agreement,
        existingCertificate,
        latestEvaluation
    };
}

/**
 * Generates an official unique WorkLedger Certificate Number
 * Format: WL-2026-XXXXXX (high entropy, alphanumeric)
 */
async function generateUniqueCertificateNumber() {
    const year = new Date().getFullYear();
    let isUnique = false;
    let certNum = "";

    while (!isUnique) {
        const randHex = crypto.randomBytes(3).toString("hex").toUpperCase();
        certNum = `WL-${year}-${randHex}`;
        const existing = await Certificate.findOne({ certificateNumber: certNum });
        if (!existing) {
            isUnique = true;
        }
    }
    return certNum;
}

/**
 * GET /api/certificates/eligibility
 * Lists students & agreements with certificate eligibility checklist
 */
async function getCertificateEligibility(req, res) {
    try {
        const user = req.user;
        let query = {};

        // Scope queries based on role
        if (user.role === "STUDENT") {
            query.studentId = user._id;
        } else if (user.role === "HOD") {
            // Find students in HOD's department
            const deptStudents = await User.find({ department: user.department, role: "STUDENT" }).select("_id");
            query.studentId = { $in: deptStudents.map(s => s._id) };
        }

        // Only look at non-cancelled agreements
        query.status = { $ne: "CANCELLED" };

        const agreements = await Agreement.find(query)
            .populate("studentId", "name email universityId department cgpa")
            .populate("employerId", "organisationName name contactEmail address")
            .populate({
                path: "offerId",
                populate: { path: "opportunityId", select: "title type startDate endDate location" }
            })
            .sort({ updatedAt: -1 });

        const results = [];
        for (const a of agreements) {
            const evalResult = await evaluateAgreementEligibility(a);
            const opp = a.offerId?.opportunityId;
            const emp = a.employerId;
            const stu = a.studentId;

            results.push({
                agreementId: a._id,
                status: a.status,
                student: {
                    id: stu?._id,
                    name: stu?.name || "Student",
                    email: stu?.email,
                    registrationNumber: stu?.universityId || "N/A",
                    department: stu?.department || "N/A"
                },
                employer: {
                    id: emp?._id,
                    name: emp?.organisationName || emp?.name || "Industry Partner"
                },
                opportunity: {
                    id: opp?._id,
                    title: opp?.title || "Internship Program",
                    type: opp?.type || "INTERNSHIP",
                    startDate: evalResult.period.startDate,
                    endDate: evalResult.period.endDate
                },
                isEligible: evalResult.isEligible,
                reasons: evalResult.reasons,
                checklist: evalResult.checklist,
                certificate: evalResult.existingCertificate ? {
                    id: evalResult.existingCertificate._id,
                    certificateNumber: evalResult.existingCertificate.certificateNumber,
                    issuedAt: evalResult.existingCertificate.issuedAt,
                    status: evalResult.existingCertificate.status
                } : null
            });
        }

        const eligibleCount = results.filter(r => r.isEligible).length;
        const issuedCount = results.filter(r => r.checklist.alreadyIssued).length;

        return res.status(200).json({
            success: true,
            count: results.length,
            eligibleCount,
            issuedCount,
            records: results
        });
    } catch (error) {
        console.error("getCertificateEligibility error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to evaluate certificate eligibility.",
            error: error.message
        });
    }
}

/**
 * POST /api/certificates/issue
 * Admin or Coordinator issues an official certificate for an eligible internship
 */
async function issueCertificate(req, res) {
    try {
        const { agreementId, signatoryName, signatoryDesignation } = req.body;

        if (!agreementId || !mongoose.Types.ObjectId.isValid(agreementId)) {
            return res.status(400).json({
                success: false,
                message: "A valid agreement ID is required for certificate issuance."
            });
        }

        const agreement = await Agreement.findById(agreementId)
            .populate("studentId", "name email universityId department")
            .populate("employerId", "organisationName name contactEmail address")
            .populate({
                path: "offerId",
                populate: { path: "opportunityId" }
            });

        if (!agreement) {
            return res.status(404).json({
                success: false,
                message: "Internship agreement not found."
            });
        }

        // Check for existing issued or revoked certificate (returns 409 Conflict)
        const existing = await Certificate.findOne({
            agreementId: agreement._id,
            status: { $in: ["ISSUED", "REVOKED"] }
        }).sort({ createdAt: -1 });
        if (existing) {
            const msg = existing.status === "REVOKED"
                ? `Certificate (${existing.certificateNumber}) for this agreement was permanently revoked and cannot be re-issued.`
                : `Certificate has already been issued (${existing.certificateNumber}). Duplicate issuance is prohibited.`;
            return res.status(409).json({
                success: false,
                message: msg,
                certificate: existing
            });
        }

        // Evaluate eligibility
        const eligibility = await evaluateAgreementEligibility(agreement);

        if (!eligibility.isEligible) {
            return res.status(400).json({
                success: false,
                message: "This student is not yet eligible for certificate issuance.",
                reasons: eligibility.reasons,
                checklist: eligibility.checklist
            });
        }

        // Generate official certificate number
        const certificateNumber = await generateUniqueCertificateNumber();

        const stu = agreement.studentId;
        const emp = agreement.employerId;
        const opp = eligibility.period?.opportunity || agreement.offerId?.opportunityId;

        const frontendUrl = (process.env.FRONTEND_URL || process.env.CLIENT_URL || "http://localhost:3000").trim().replace(/\/+$/, "");
        const verificationUrl = `${frontendUrl}/verify-certificate/${certificateNumber}`;

        const metadata = {
            studentName: stu?.name || "Student Name",
            registrationNumber: stu?.universityId || "N/A",
            department: stu?.department || "N/A",
            internshipTitle: opp?.title || "Industrial Internship",
            employerName: emp?.organisationName || emp?.name || "Industry Partner",
            startDate: eligibility.period.startDate,
            endDate: eligibility.period.endDate,
            totalHoursVerified: eligibility.checklist.totalVerifiedHours,
            creditsEarned: eligibility.checklist.creditsEarned,
            evaluationScore: eligibility.checklist.evaluationScore,
            signatoryName: signatoryName ? String(signatoryName).trim() : (req.user?.name || "Institutional Placement Directorate"),
            signatoryDesignation: signatoryDesignation ? String(signatoryDesignation).trim() : (req.user?.role === "ADMIN" ? "System Administrator" : "Internship Coordinator"),
            verificationUrl
        };

        const certificate = await Certificate.create({
            studentId: stu._id,
            agreementId: agreement._id,
            certificateNumber,
            issuedBy: req.user._id,
            issuedAt: new Date(),
            status: "ISSUED",
            metadata
        });

        // Record audit entry
        await AuditEntry.create({
            actorId: req.user._id,
            action: "CERTIFICATE_ISSUED",
            entityType: "Certificate",
            entityId: certificate._id,
            details: {
                certificateNumber,
                studentId: stu._id,
                agreementId: agreement._id,
                totalHours: metadata.totalHoursVerified,
                credits: metadata.creditsEarned
            }
        });

        return res.status(201).json({
            success: true,
            message: `Certificate ${certificateNumber} successfully issued.`,
            certificate
        });
    } catch (error) {
        console.error("issueCertificate error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to issue certificate.",
            error: error.message
        });
    }
}

/**
 * GET /api/certificates/my-certificates
 * Authenticated student retrieves their issued certificates
 */
async function getMyCertificates(req, res) {
    try {
        const certificates = await Certificate.find({
            studentId: req.user._id,
            status: { $in: ["ISSUED", "REVOKED"] }
        })
        .populate("issuedBy", "name role email")
        .populate("revokedBy", "name role")
        .sort({ issuedAt: -1 });

        return res.status(200).json({
            success: true,
            count: certificates.length,
            certificates
        });
    } catch (error) {
        console.error("getMyCertificates error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve student certificates.",
            error: error.message
        });
    }
}

/**
 * GET /api/certificates/all
 * Admin, Coordinator, HOD, Dean lists issued and revoked certificates
 */
async function getAllCertificates(req, res) {
    try {
        const { search, department, status } = req.query;
        let query = {};

        if (status && status.toUpperCase() !== "ALL") {
            query.status = status.toUpperCase();
        } else {
            query.status = { $in: ["ISSUED", "REVOKED"] };
        }

        // HOD scope
        if (req.user.role === "HOD") {
            const deptStudents = await User.find({ department: req.user.department, role: "STUDENT" }).select("_id");
            query.studentId = { $in: deptStudents.map(s => s._id) };
        } else if (department) {
            const deptStudents = await User.find({ department, role: "STUDENT" }).select("_id");
            query.studentId = { $in: deptStudents.map(s => s._id) };
        }

        if (search) {
            const searchRegex = new RegExp(search.trim(), "i");
            query.$or = [
                { certificateNumber: searchRegex },
                { "metadata.studentName": searchRegex },
                { "metadata.registrationNumber": searchRegex },
                { "metadata.employerName": searchRegex },
                { "metadata.internshipTitle": searchRegex }
            ];
        }

        const certificates = await Certificate.find(query)
            .populate("studentId", "name universityId email department")
            .populate("issuedBy", "name role email")
            .populate("revokedBy", "name role email")
            .sort({ issuedAt: -1 });

        return res.status(200).json({
            success: true,
            count: certificates.length,
            certificates
        });
    } catch (error) {
        console.error("getAllCertificates error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve certificates.",
            error: error.message
        });
    }
}

/**
 * GET /api/certificates/stats
 * Institutional certificate metrics
 */
async function getCertificateStats(req, res) {
    try {
        let studentFilter = {};
        if (req.user.role === "HOD") {
            const deptStudents = await User.find({ department: req.user.department, role: "STUDENT" }).select("_id");
            studentFilter = { studentId: { $in: deptStudents.map(s => s._id) } };
        }

        const totalIssued = await Certificate.countDocuments({ ...studentFilter, status: "ISSUED" });
        const revokedCount = await Certificate.countDocuments({ ...studentFilter, status: "REVOKED" });

        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        startOfMonth.setHours(0, 0, 0, 0);

        const issuedThisMonth = await Certificate.countDocuments({
            ...studentFilter,
            status: "ISSUED",
            issuedAt: { $gte: startOfMonth }
        });

        // Compute eligible and pending counts using the exact same non-cancelled agreement set as getCertificateEligibility
        let agreementQuery = { status: { $ne: "CANCELLED" } };
        if (req.user.role === "HOD") {
            const deptStudents = await User.find({ department: req.user.department, role: "STUDENT" }).select("_id");
            agreementQuery.studentId = { $in: deptStudents.map(s => s._id) };
        }

        const agreements = await Agreement.find(agreementQuery)
            .populate({
                path: "offerId",
                populate: { path: "opportunityId", select: "title type startDate endDate" }
            });
        let eligibleCount = 0;
        let pendingCount = 0;

        for (const a of agreements) {
            const evalResult = await evaluateAgreementEligibility(a);
            if (evalResult.isEligible) eligibleCount++;
            if (!evalResult.checklist.alreadyIssued && !evalResult.checklist.isRevoked && !evalResult.isEligible) pendingCount++;
        }

        return res.status(200).json({
            success: true,
            stats: {
                totalIssued,
                revokedCount,
                issuedThisMonth,
                eligibleCount,
                pendingCount
            }
        });
    } catch (error) {
        console.error("getCertificateStats error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve certificate statistics.",
            error: error.message
        });
    }
}

/**
 * Shared helper that enriches missing/placeholder certificate metadata from authoritative
 * Agreement, Student, Employer, Opportunity, HourLog, CreditApproval, and Evaluation records.
 * Never fabricates names, dates, or scores.
 */
async function resolveCertificateMetadata(certificate) {
    let meta = certificate.metadata
        ? (typeof certificate.metadata.toObject === "function" ? certificate.metadata.toObject() : { ...certificate.metadata })
        : {};

    const agreement = certificate.agreementId;
    const student = agreement?.studentId || certificate.studentId;
    const employer = agreement?.employerId;
    const opportunity = agreement?.offerId?.opportunityId;
    const issuer = certificate.issuedBy;

    const isPlaceholder = (val, placeholders) => !val || placeholders.includes(String(val).trim());

    const needsEnrichment =
        isPlaceholder(meta.internshipTitle, ["Internship Title", "N/A"]) ||
        isPlaceholder(meta.employerName, ["Industry Partner Organization", "Industry Partner", "N/A"]) ||
        isPlaceholder(meta.studentName, ["Student Name", "N/A"]) ||
        isPlaceholder(meta.registrationNumber, ["N/A"]) ||
        !meta.startDate ||
        !meta.endDate ||
        !meta.totalHoursVerified ||
        !meta.creditsEarned ||
        !meta.verificationUrl;

    if (needsEnrichment) {
        let verifiedLogs = [];
        let approvedCredits = null;
        let evalRecord = null;
        if (agreement?._id) {
            [verifiedLogs, approvedCredits, evalRecord] = await Promise.all([
                (!meta.totalHoursVerified || !meta.endDate)
                    ? HourLog.find({ agreementId: agreement._id, status: "VERIFIED", isTest: { $ne: true } }).select("hours date").lean()
                    : Promise.resolve([]),
                !meta.creditsEarned
                    ? CreditApproval.findOne({ agreementId: agreement._id, status: "APPROVED" }).select("credits").lean()
                    : Promise.resolve(null),
                !meta.evaluationScore
                    ? Evaluation.findOne({ agreementId: agreement._id, status: { $in: ["COMPLETED", "SUBMITTED"] } }).sort({ score: -1 }).select("score").lean()
                    : Promise.resolve(null)
            ]);
        }

        const totalHoursFromLogs = verifiedLogs.reduce((acc, log) => acc + (log.hours || 0), 0);
        const period = agreement ? await resolveAgreementPeriod(agreement, verifiedLogs) : { startDate: null, endDate: null };

        const frontendUrl = (process.env.FRONTEND_URL || process.env.CLIENT_URL || "http://localhost:3000").trim().replace(/\/+$/, "");
        const verificationUrl = meta.verificationUrl || `${frontendUrl}/verify-certificate/${certificate.certificateNumber}`;

        let computedCredits = Number(meta.creditsEarned) || (approvedCredits?.credits || 0);
        const resolvedHours = Number(meta.totalHoursVerified) > 0 ? Number(meta.totalHoursVerified) : totalHoursFromLogs;
        if (!computedCredits && resolvedHours > 0) {
            if (resolvedHours >= 360) computedCredits = 12;
            else if (resolvedHours >= 240) computedCredits = 8;
            else if (resolvedHours >= 120) computedCredits = 4;
            else if (resolvedHours >= 60) computedCredits = 2;
        }

        meta = {
            ...meta,
            studentName: !isPlaceholder(meta.studentName, ["Student Name"]) ? meta.studentName : (student?.name || "Student Name"),
            registrationNumber: !isPlaceholder(meta.registrationNumber, ["N/A"]) ? meta.registrationNumber : (student?.universityId || "N/A"),
            department: !isPlaceholder(meta.department, ["Academic Department", "N/A"]) ? meta.department : (student?.department || "N/A"),
            internshipTitle: !isPlaceholder(meta.internshipTitle, ["Internship Title"]) ? meta.internshipTitle : (opportunity?.title || "Industrial Internship"),
            employerName: !isPlaceholder(meta.employerName, ["Industry Partner Organization"]) ? meta.employerName : (employer?.organisationName || employer?.name || "Industry Partner"),
            startDate: meta.startDate || period.startDate || null,
            endDate: meta.endDate || period.endDate || null,
            totalHoursVerified: resolvedHours,
            creditsEarned: computedCredits,
            evaluationScore: Number(meta.evaluationScore) > 0 ? Number(meta.evaluationScore) : (evalRecord?.score || 0),
            signatoryName: meta.signatoryName || issuer?.name || "Institutional Placement Directorate",
            signatoryDesignation: meta.signatoryDesignation || (issuer?.role === "ADMIN" ? "System Administrator" : "Internship Coordinator"),
            verificationUrl
        };
    }

    return meta;
}

/**
 * GET /api/certificates/:certificateNumber/download
 * Downloads high-resolution PDF certificate with embedded verification QR code
 */
async function downloadCertificate(req, res) {
    try {
        const certNum = req.params.certificateNumber.trim().toUpperCase();

        const certificate = await Certificate.findOne({ certificateNumber: certNum })
            .populate("studentId", "name universityId email department")
            .populate("issuedBy", "name role")
            .populate({
                path: "agreementId",
                populate: [
                    { path: "studentId", select: "name universityId email department" },
                    { path: "employerId", select: "name organisationName email" },
                    {
                        path: "offerId",
                        populate: { path: "opportunityId" }
                    }
                ]
            });

        if (!certificate) {
            return res.status(404).json({
                success: false,
                message: "Certificate not found."
            });
        }

        // Authorization check: If logged in as a student, ensure student can only download their own
        const studentObjId = certificate.studentId?._id || certificate.studentId;
        if (req.user && req.user.role === "STUDENT" && studentObjId && studentObjId.toString() !== req.user._id.toString()) {
            return res.status(403).json({
                success: false,
                message: "Forbidden: You cannot download another student's certificate."
            });
        }

        if (certificate.status === "REVOKED") {
            return res.status(403).json({
                success: false,
                isRevoked: true,
                status: "REVOKED",
                revokedAt: certificate.revokedAt,
                revocationReason: certificate.revocationReason || "Revoked by institutional authority.",
                message: "This certificate has been revoked and cannot be downloaded."
            });
        }

        if (certificate.status !== "ISSUED") {
            return res.status(400).json({
                success: false,
                message: `Certificate cannot be downloaded in status '${certificate.status}'.`
            });
        }

        const meta = await resolveCertificateMetadata(certificate);

        const pdfBuffer = await generateCertificatePdf({
            ...meta,
            certificateNumber: certificate.certificateNumber,
            issuedAt: certificate.issuedAt
        });

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="WorkLedger-Certificate-${certNum}.pdf"`);
        res.setHeader("Content-Length", pdfBuffer.length);

        return res.send(pdfBuffer);
    } catch (error) {
        console.error("downloadCertificate error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to generate certificate PDF.",
            error: error.message
        });
    }
}

/**
 * GET /api/certificates/verify/:certificateNumber
 * PUBLIC verification endpoint (No login required)
 * Returns safe, limited verification fields
 */
async function verifyCertificatePublic(req, res) {
    try {
        const certNum = (req.params.certificateNumber || "").trim().toUpperCase();

        if (!certNum) {
            return res.status(400).json({
                success: false,
                isValid: false,
                message: "Certificate number parameter is required."
            });
        }

        const certificate = await Certificate.findOne({ certificateNumber: certNum })
            .populate("studentId", "name universityId email department")
            .populate("issuedBy", "name role")
            .populate({
                path: "agreementId",
                populate: [
                    { path: "studentId", select: "name universityId email department" },
                    { path: "employerId", select: "name organisationName email" },
                    {
                        path: "offerId",
                        populate: { path: "opportunityId" }
                    }
                ]
            });

        if (!certificate) {
            return res.status(404).json({
                success: false,
                isValid: false,
                isRevoked: false,
                message: "Certificate not found."
            });
        }

        const meta = await resolveCertificateMetadata(certificate);

        if (certificate.status === "REVOKED") {
            return res.status(200).json({
                success: true,
                isValid: false,
                isRevoked: true,
                message: "This certificate has been officially revoked and is no longer valid.",
                certificate: {
                    certificateNumber: certificate.certificateNumber,
                    studentName: meta.studentName || "Credential Holder",
                    registrationNumber: meta.registrationNumber || "N/A",
                    department: meta.department || "N/A",
                    internshipTitle: meta.internshipTitle || "N/A",
                    employerName: meta.employerName || "N/A",
                    startDate: meta.startDate || null,
                    endDate: meta.endDate || null,
                    issuedAt: certificate.issuedAt,
                    status: "REVOKED",
                    revokedAt: certificate.revokedAt,
                    revocationReason: certificate.revocationReason || "Revoked by institutional authority."
                }
            });
        }

        if (certificate.status !== "ISSUED") {
            return res.status(404).json({
                success: false,
                isValid: false,
                isRevoked: false,
                message: "Certificate not found or not currently active."
            });
        }

        // Return only authenticated, public verification metadata (zero sensitive data)
        return res.status(200).json({
            success: true,
            isValid: true,
            isRevoked: false,
            certificate: {
                certificateNumber: certificate.certificateNumber,
                studentName: meta.studentName || "Verified Student",
                registrationNumber: meta.registrationNumber || "N/A",
                department: meta.department || "N/A",
                internshipTitle: meta.internshipTitle || "N/A",
                employerName: meta.employerName || "N/A",
                startDate: meta.startDate || null,
                endDate: meta.endDate || null,
                totalHoursVerified: meta.totalHoursVerified || 0,
                creditsEarned: meta.creditsEarned || 0,
                evaluationScore: meta.evaluationScore || 0,
                issuedAt: certificate.issuedAt,
                status: certificate.status,
                signatoryName: meta.signatoryName || "WorkLedger Academic Directorate",
                signatoryDesignation: meta.signatoryDesignation || "Authorized Institutional Signatory",
                verificationUrl: meta.verificationUrl
            }
        });
    } catch (error) {
        console.error("verifyCertificatePublic error:", error);
        return res.status(500).json({
            success: false,
            isValid: false,
            message: "Certificate verification service error.",
            error: error.message
        });
    }
}

/**
 * PATCH /api/certificates/:id/revoke
 * Admin or Coordinator revokes an issued certificate with an audit trail
 */
async function revokeCertificate(req, res) {
    try {
        if (!req.user || !["ADMIN", "INTERNSHIP_COORDINATOR"].includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: "Forbidden: Only Admin or Internship Coordinator may revoke certificates."
            });
        }

        const rawId = typeof req.params.id === "string" ? req.params.id.trim() : "";
        if (!rawId) {
            return res.status(400).json({
                success: false,
                message: "A certificate identifier is required."
            });
        }

        const isObjectId = mongoose.Types.ObjectId.isValid(rawId);
        const isCertNumberFormat = /^(WL|CERT)-[A-Z0-9-]+$/i.test(rawId);
        if (!isObjectId && !isCertNumberFormat) {
            return res.status(400).json({
                success: false,
                message: "Malformed certificate identifier."
            });
        }

        const rawReason = req.body?.reason;
        const reason = typeof rawReason === "string" ? rawReason.trim() : "";
        if (!reason) {
            return res.status(400).json({
                success: false,
                message: "A non-empty revocation reason is required."
            });
        }
        if (reason.length > 1000) {
            return res.status(400).json({
                success: false,
                message: "Revocation reason must not exceed 1000 characters."
            });
        }

        const lookupQuery = isObjectId ? { _id: rawId } : { certificateNumber: rawId.toUpperCase() };
        const existingCert = await Certificate.findOne(lookupQuery);

        if (!existingCert) {
            return res.status(404).json({
                success: false,
                message: "Certificate not found."
            });
        }

        if (existingCert.status === "REVOKED") {
            return res.status(409).json({
                success: false,
                message: "Certificate has already been revoked."
            });
        }

        if (existingCert.status !== "ISSUED") {
            return res.status(400).json({
                success: false,
                message: `Only ISSUED certificates can be revoked (current status: '${existingCert.status}').`
            });
        }

        const revokedAt = new Date();
        let updatedCert = null;
        let session = null;

        try {
            session = await mongoose.startSession();
            await session.withTransaction(async () => {
                const updated = await Certificate.findOneAndUpdate(
                    { _id: existingCert._id, status: "ISSUED" },
                    {
                        $set: {
                            status: "REVOKED",
                            revokedAt,
                            revokedBy: req.user._id,
                            revocationReason: reason
                        }
                    },
                    { new: true, session }
                );

                if (!updated) {
                    const conflictErr = new Error("CONCURRENT_REVOCATION_CONFLICT");
                    conflictErr.statusCode = 409;
                    throw conflictErr;
                }

                await AuditEntry.create(
                    [
                        {
                            actorId: req.user._id,
                            action: "CERTIFICATE_REVOKED",
                            entityType: "Certificate",
                            entityId: updated._id,
                            details: {
                                certificateNumber: updated.certificateNumber,
                                agreementId: updated.agreementId,
                                studentId: updated.studentId,
                                revocationReason: reason,
                                actorRole: req.user.role
                            },
                            ipAddress: req.ip
                        }
                    ],
                    { session }
                );

                updatedCert = updated;
            });
        } catch (txErr) {
            if (txErr.statusCode === 409) {
                return res.status(409).json({
                    success: false,
                    message: "Certificate has already been revoked."
                });
            }

            // Graceful atomic + compensating rollback fallback when MongoDB instance has no replica set transactions
            const msg = String(txErr?.message || "");
            if (msg.includes("Transaction numbers are only allowed") || msg.includes("sessions")) {
                const updated = await Certificate.findOneAndUpdate(
                    { _id: existingCert._id, status: "ISSUED" },
                    {
                        $set: {
                            status: "REVOKED",
                            revokedAt,
                            revokedBy: req.user._id,
                            revocationReason: reason
                        }
                    },
                    { new: true }
                );

                if (!updated) {
                    return res.status(409).json({
                        success: false,
                        message: "Certificate has already been revoked."
                    });
                }

                try {
                    await AuditEntry.create({
                        actorId: req.user._id,
                        action: "CERTIFICATE_REVOKED",
                        entityType: "Certificate",
                        entityId: updated._id,
                        details: {
                            certificateNumber: updated.certificateNumber,
                            agreementId: updated.agreementId,
                            studentId: updated.studentId,
                            revocationReason: reason,
                            actorRole: req.user.role
                        },
                        ipAddress: req.ip
                    });
                } catch (auditErr) {
                    await Certificate.findByIdAndUpdate(updated._id, {
                        $set: {
                            status: "ISSUED",
                            revokedAt: null,
                            revokedBy: null,
                            revocationReason: ""
                        }
                    });
                    throw auditErr;
                }

                updatedCert = updated;
            } else {
                throw txErr;
            }
        } finally {
            if (session) {
                await session.endSession().catch(() => {});
            }
        }

        const populated = await Certificate.findById(updatedCert._id)
            .populate("studentId", "name universityId email department")
            .populate("issuedBy", "name role email")
            .populate("revokedBy", "name role email");

        return res.status(200).json({
            success: true,
            message: `Certificate ${populated.certificateNumber} has been permanently revoked.`,
            certificate: populated
        });
    } catch (error) {
        console.error("revokeCertificate error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to revoke certificate.",
            error: error.message
        });
    }
}

module.exports = {
    getCertificateEligibility,
    issueCertificate,
    getMyCertificates,
    getAllCertificates,
    getCertificateStats,
    downloadCertificate,
    verifyCertificatePublic,
    revokeCertificate
};
