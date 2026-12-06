const mongoose = require("mongoose");
const Agreement = require("../models/Agreement");
const Signature = require("../models/Signature");
const Offer = require("../models/Offer");
const Application = require("../models/Application");
const Employer = require("../models/Employer");
const User = require("../models/User");
const AuditEntry = require("../models/AuditEntry");
const {
    buildIndustrySupervisorAgreementQuery,
    isIndustrySupervisorAuthorizedForAgreement
} = require("../utils/supervisorScope");

/**
 * Resolves the best active Faculty Supervisor for a student when none is specified.
 */
async function resolveDefaultFacultySupervisor(studentId) {
    const studentUser = studentId ? await User.findById(studentId).select("department") : null;
    let defaultFaculty = null;

    if (studentUser && studentUser.department) {
        defaultFaculty = await User.findOne({
            role: "FACULTY_SUPERVISOR",
            department: studentUser.department,
            isActive: true
        });
    }
    if (!defaultFaculty) {
        defaultFaculty = await User.findOne({
            role: "FACULTY_SUPERVISOR",
            $or: [{ uid: "FAC-000001" }, { email: "shreyarawat72@gmail.com" }],
            isActive: true
        });
    }
    if (!defaultFaculty) {
        defaultFaculty = await User.findOne({ role: "FACULTY_SUPERVISOR", isActive: true }).sort({ uid: 1 });
    }
    return defaultFaculty ? defaultFaculty._id : null;
}

/**
 * Creates a placement Agreement for an Offer if one does not already exist.
 * When no active Faculty Supervisor exists yet, creates a DRAFT Agreement awaiting assignment
 * instead of silently skipping placement formalization.
 */
async function ensurePlacementAgreementForOffer({
    offer,
    actorId,
    studentId = null,
    employerId = null,
    facultySupervisorId = null,
    templateVersion = "v1.0-NEP2020",
    executedDocument = ""
}) {
    const existingAgreement = await Agreement.findOne({ offerId: offer._id });
    if (existingAgreement) {
        return { agreement: existingAgreement, signatures: [], alreadyExisted: true };
    }

    const targetStudentId = studentId || offer.studentId?._id || offer.studentId;
    const targetEmployerId = employerId || offer.employerId?._id || offer.employerId;

    let targetFacultyId = facultySupervisorId || null;
    if (targetFacultyId) {
        const facultyUser = await User.findOne({ _id: targetFacultyId, role: "FACULTY_SUPERVISOR", isActive: true }).select("_id");
        if (!facultyUser) {
            const err = new Error("Selected faculty supervisor was not found or is inactive.");
            err.statusCode = 400;
            throw err;
        }
    } else {
        targetFacultyId = await resolveDefaultFacultySupervisor(targetStudentId);
    }

    const initialStatus = targetFacultyId ? "PENDING_SIGNATURE" : "DRAFT";
    const agreement = await Agreement.create({
        offerId: offer._id,
        studentId: targetStudentId,
        employerId: targetEmployerId,
        facultySupervisorId: targetFacultyId,
        templateVersion: templateVersion ? String(templateVersion).trim() : "v1.0-NEP2020",
        status: initialStatus,
        executedDocument: executedDocument ? String(executedDocument).trim() : ""
    });

    const empDoc = await Employer.findById(targetEmployerId).select("primaryAdminId");
    const employerSignerId = empDoc?.primaryAdminId || offer.employerId?.primaryAdminId || actorId;

    const signatureSpecs = [
        {
            agreementId: agreement._id,
            signerId: targetStudentId,
            signerRole: "STUDENT",
            status: "PENDING"
        },
        {
            agreementId: agreement._id,
            signerId: employerSignerId,
            signerRole: "EMPLOYER_ADMIN",
            status: "PENDING"
        }
    ];

    if (targetFacultyId) {
        signatureSpecs.push({
            agreementId: agreement._id,
            signerId: targetFacultyId,
            signerRole: "FACULTY_SUPERVISOR",
            status: "PENDING"
        });
    }

    const signatures = await Signature.insertMany(signatureSpecs);

    await AuditEntry.create({
        actorId,
        action: "AGREEMENT_CREATED",
        entityType: "Agreement",
        entityId: agreement._id,
        details: {
            offerId: offer._id,
            studentId: targetStudentId,
            employerId: targetEmployerId,
            facultySupervisorId: targetFacultyId,
            status: initialStatus
        }
    });

    return { agreement, signatures, alreadyExisted: false };
}

/**
 * POST /api/agreements
 * Generates tripartite agreement for an offer and initializes required signature slots
 */
async function createAgreement(req, res) {
    try {
        const { offerId, applicationId, studentId, employerId, facultySupervisorId, templateVersion, executedDocument } = req.body;

        let targetOfferId = offerId;
        if (!targetOfferId && applicationId) {
            if (!mongoose.Types.ObjectId.isValid(applicationId)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid application ID format."
                });
            }
            let foundOffer = await Offer.findOne({ applicationId });
            if (!foundOffer) {
                const Application = require("../models/Application");
                const appDoc = await Application.findById(applicationId).populate("opportunityId");
                if (appDoc) {
                    foundOffer = await Offer.create({
                        applicationId: appDoc._id,
                        studentId: appDoc.studentId,
                        opportunityId: appDoc.opportunityId._id,
                        employerId: appDoc.opportunityId.employerId,
                        status: "PENDING",
                        stipend: appDoc.opportunityId.stipend || { amount: 0, currency: "INR", period: "MONTHLY" },
                        offeredAt: new Date()
                    });
                }
            }
            if (foundOffer) {
                targetOfferId = foundOffer._id;
            }
        }

        if (!targetOfferId) {
            return res.status(400).json({
                success: false,
                message: "Offer ID or Application ID is required to generate a tripartite agreement."
            });
        }

        if (!mongoose.Types.ObjectId.isValid(targetOfferId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid offer ID format."
            });
        }

        const offer = await Offer.findById(targetOfferId).populate("studentId employerId opportunityId");
        if (!offer) {
            return res.status(404).json({
                success: false,
                message: "Offer not found."
            });
        }

        const { agreement, signatures, alreadyExisted } = await ensurePlacementAgreementForOffer({
            offer,
            actorId: req.user._id,
            studentId,
            employerId,
            facultySupervisorId,
            templateVersion,
            executedDocument
        });

        if (alreadyExisted) {
            return res.status(409).json({
                success: false,
                message: "A tripartite agreement has already been created for this offer.",
                agreementId: agreement._id
            });
        }

        return res.status(201).json({
            success: true,
            message: agreement.status === "PENDING_SIGNATURE"
                ? "Tripartite agreement generated and signature workflows initialized."
                : "Placement agreement created as DRAFT. Assign a Faculty Supervisor to initialize all 3 signatures.",
            agreement,
            signatures
        });
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(400).json({
                success: false,
                message: error.message
            });
        }
        console.error("createAgreement error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to create tripartite agreement.",
            error: error.message
        });
    }
}

/**
 * GET /api/agreements/:id
 * Retrieves tripartite agreement with related signatures and participants
 */
async function getAgreementById(req, res) {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid agreement ID format."
            });
        }

        const agreement = await Agreement.findById(id)
            .populate("studentId", "name email studentId universityId department")
            .populate("employerId", "companyName name address website primaryAdminId")
            .populate("facultySupervisorId", "name email department")
            .populate("industrySupervisorId", "name email uid department employerId")
            .populate({
                path: "offerId",
                populate: { path: "opportunityId", select: "title type stipend duration location" }
            });

        if (!agreement) {
            return res.status(404).json({
                success: false,
                message: "Agreement not found."
            });
        }

        // Permission check
        const isStudent = agreement.studentId?._id?.toString() === req.user._id.toString();
        const isFaculty = agreement.facultySupervisorId?._id?.toString() === req.user._id.toString();
        const isEmployer = agreement.employerId?.primaryAdminId?.toString() === req.user._id.toString();
        const isIndustrySupervisor =
            req.user.role === "INDUSTRY_SUPERVISOR" &&
            isIndustrySupervisorAuthorizedForAgreement(req.user, agreement);
        const isElevated = ["INTERNSHIP_COORDINATOR", "HOD", "DEAN", "ADMIN"].includes(req.user.role);

        if (!isStudent && !isFaculty && !isEmployer && !isIndustrySupervisor && !isElevated) {
            return res.status(403).json({
                success: false,
                message: "Forbidden: You do not have permission to view this tripartite agreement."
            });
        }

        const signatures = await Signature.find({ agreementId: agreement._id })
            .populate("signerId", "name email role");

        return res.status(200).json({
            success: true,
            agreement,
            signatures
        });
    } catch (error) {
        console.error("getAgreementById error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve agreement.",
            error: error.message
        });
    }
}

/**
 * GET /api/agreements/my
 * Returns agreements relevant to the authenticated caller
 */
async function getMyAgreements(req, res) {
    try {
        let query = {};

        if (req.user.role === "STUDENT") {
            query.studentId = req.user._id;
        } else if (req.user.role === "FACULTY_SUPERVISOR") {
            query.facultySupervisorId = req.user._id;
        } else if (req.user.role === "INDUSTRY_SUPERVISOR") {
            query = buildIndustrySupervisorAgreementQuery(req.user);
        } else if (req.user.role === "EMPLOYER_ADMIN") {
            const employer = await Employer.findOne({ primaryAdminId: req.user._id });
            if (employer) {
                query.employerId = employer._id;
            } else {
                return res.status(200).json({ success: true, count: 0, agreements: [] });
            }
        } else if (req.user.role === "HOD") {
            const deptStudents = await User.find({ department: req.user.department }).select("_id");
            query.studentId = { $in: deptStudents.map((s) => s._id) };
        }

        const agreements = await Agreement.find(query)
            .populate("studentId", "name email studentId universityId department uid")
            .populate("employerId", "companyName organisationName name contactEmail uid")
            .populate("facultySupervisorId", "name email department uid")
            .populate("industrySupervisorId", "name email uid department employerId")
            .populate({
                path: "offerId",
                populate: { path: "opportunityId", select: "title type stipend duration location" }
            })
            .sort({ createdAt: -1 });

        const enrichedAgreements = await Promise.all(
            agreements.map(async (agr) => {
                const signatures = await Signature.find({ agreementId: agr._id })
                    .populate("signerId", "name email role uid");
                const obj = agr.toObject();
                obj.signatures = signatures;
                return obj;
            })
        );

        return res.status(200).json({
            success: true,
            count: enrichedAgreements.length,
            agreements: enrichedAgreements
        });
    } catch (error) {
        console.error("getMyAgreements error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve agreements.",
            error: error.message
        });
    }
}

/**
 * POST /api/agreements/:id/sign
 * Digital signature submission by Student, Employer, or Faculty Supervisor
 */
async function signAgreement(req, res) {
    try {
        const { id } = req.params;
        const { signatureReference } = req.body;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid agreement ID format."
            });
        }

        const agreement = await Agreement.findById(id);
        if (!agreement) {
            return res.status(404).json({
                success: false,
                message: "Agreement not found."
            });
        }

        // Check authorization: caller must have a valid signature slot on this agreement
        let signature = await Signature.findOne({
            agreementId: agreement._id,
            signerId: req.user._id
        });

        // Fallback for employer admin if signature was recorded under primaryAdminId
        if (!signature && req.user.role === "EMPLOYER_ADMIN") {
            const employer = await Employer.findOne({ primaryAdminId: req.user._id });
            if (employer && agreement.employerId.toString() === employer._id.toString()) {
                signature = await Signature.findOne({
                    agreementId: agreement._id,
                    signerRole: "EMPLOYER_ADMIN"
                });
            }
        }

        if (!signature) {
            return res.status(403).json({
                success: false,
                message: "Forbidden: No pending signature slot found for your account on this agreement."
            });
        }

        if (agreement.status === "EXECUTED") {
            return res.status(400).json({
                success: false,
                message: "Agreement has already been fully executed by all parties."
            });
        }

        if (agreement.status === "CANCELLED") {
            return res.status(400).json({
                success: false,
                message: "Cannot sign a cancelled agreement."
            });
        }

        if (signature.status === "SIGNED") {
            return res.status(400).json({
                success: false,
                message: "You have already signed this tripartite agreement."
            });
        }

        // Record digital signature
        const refString = signatureReference
            ? String(signatureReference).trim()
            : `DIGISIG-${req.user.role}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

        signature.status = "SIGNED";
        signature.signatureReference = refString;
        signature.signedAt = new Date();
        signature.signerId = req.user._id;
        await signature.save();

        // Check if all 3 tripartite signatures (Student, Employer, Faculty) are SIGNED and Faculty is assigned
        const [remainingPending, signedCount] = await Promise.all([
            Signature.countDocuments({
                agreementId: agreement._id,
                status: { $ne: "SIGNED" }
            }),
            Signature.countDocuments({
                agreementId: agreement._id,
                status: "SIGNED"
            })
        ]);

        let isFullyExecuted = false;
        if (agreement.facultySupervisorId && remainingPending === 0 && signedCount >= 3) {
            agreement.status = "EXECUTED";
            agreement.signedAt = new Date();
            await agreement.save();
            isFullyExecuted = true;

            // Auto-accept Offer & Application upon tripartite execution
            if (agreement.offerId) {
                const updatedOffer = await Offer.findByIdAndUpdate(
                    agreement.offerId,
                    {
                        status: "ACCEPTED",
                        acceptedAt: new Date()
                    },
                    { new: true }
                );
                if (updatedOffer?.applicationId) {
                    await Application.findByIdAndUpdate(updatedOffer.applicationId, { status: "ACCEPTED" });
                }
            }

            await AuditEntry.create({
                actorId: req.user._id,
                action: "AGREEMENT_EXECUTED",
                entityType: "Agreement",
                entityId: agreement._id,
                details: { status: "EXECUTED", executionDate: new Date() }
            });
        }

        return res.status(200).json({
            success: true,
            message: isFullyExecuted
                ? "Tripartite agreement fully executed by all parties!"
                : "Your digital signature has been recorded. Awaiting remaining counter-signatures.",
            agreement,
            signature,
            isFullyExecuted
        });
    } catch (error) {
        console.error("signAgreement error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to sign agreement.",
            error: error.message
        });
    }
}

module.exports = {
    createAgreement,
    getAgreementById,
    getMyAgreements,
    signAgreement,
    ensurePlacementAgreementForOffer
};
